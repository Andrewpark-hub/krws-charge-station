// SPDX-License-Identifier: MIT
pragma solidity 0.8.31;

import {ERC20} from "@openzeppelin/contracts@5.1.0/token/ERC20/ERC20.sol";
import {Ownable} from "@openzeppelin/contracts@5.1.0/access/Ownable.sol";

/// @title KRWS - 원화 스테이블코인 실습 (6단계: 발행사를 멀티시그로)
/// @notice 1 KRWS = 1원. 발행사(owner)만 새로 찍을 수 있고,
///         상환은 보유자가 자기 토큰을 직접 태우면서 신청한다.
///         발행은 감사인이 올린 은행 잔고(준비금)를 넘을 수 없다.
///         KYC 확인된 주소끼리만 받고 보내고 상환할 수 있다.
///         발행사가 동결한 주소는 아무것도 못 하고, 동결하고 7일이 지나면 그 잔고를 태울 수 있다.
///         하루에 1억 원까지만 찍을 수 있고, 사고가 나면 발행사나 감사인이 전체를 멈출 수 있다.
///         발행사(owner)는 사람 한 명이 아니라 KRWSMultiSig 로 두고, 3명 중 2명이 승인해야 움직인다.
/// @dev 고친 것: 발행사가 남의 잔고를 마음대로 지우지 못한다 (1단계, test/naive/NaiveKRWS.sol 반례)
///      고친 것: 준비금보다 많이 못 찍고, 준비금은 발행사가 아니라 감사인이 올린다 (2단계, test/naive/NaiveReserveKRWS.sol 반례)
///      고친 것: 발행 때만이 아니라 모든 이동에서 KYC를 확인한다 (3단계, test/naive/NaiveKycKRWS.sol 반례)
///      고친 것: 묶인 돈은 동결한 주소만, 7일 기다린 뒤에만 태울 수 있다 (4단계, test/naive/NaiveFreezeKRWS.sol 반례)
///      고친 것: 하루 한도는 상수라 발행사 키를 훔쳐도 못 올리고, 정지는 감사인만 푼다 (5단계, test/naive/NaiveLimitKRWS.sol 반례)
///      고친 것: 정지가 3일 넘게 안 풀리면 발행사도 풀 수 있고, 정지 중에는 동결 잔고도 못 태운다 (6단계)
///      못 고친 것: 감사인이 거짓 숫자를 올리면 막을 수 없다 (하루 1억 원까지로 줄었을 뿐)
///      못 고친 것: 이 컨트랙트는 owner 가 멀티시그인지 모른다. 사람 지갑 하나를 owner 로 넣으면 5단계와 똑같다.
contract KRWS is ERC20, Ownable {
    event Issued(address indexed to, uint256 amount);
    event RedeemRequested(uint256 indexed requestId, address indexed holder, uint256 amount);
    event ReserveReported(uint256 amount, uint256 reportedAt);
    event KycUpdated(address indexed account, bool verified);
    event Frozen(address indexed account);
    event Unfrozen(address indexed account);
    event FrozenFundsDestroyed(address indexed account, uint256 amount);
    event Paused(address indexed by);
    event Unpaused(address indexed by);

    // 상환 신청 번호. 발행사가 은행 송금 내역이랑 맞춰 볼 때 쓴다.
    uint256 public redeemCount;

    // 은행 잔고를 확인해서 올리는 회계법인 같은 역할. 발행사와 다른 주소.
    address public immutable auditor;

    // 감사인이 마지막으로 올린 은행 잔고(원)와 올린 시각
    uint256 public reserve;
    uint256 public reserveUpdatedAt;

    // 보고가 하루 넘게 안 올라오면 발행을 멈춘다
    uint256 public constant REPORT_VALID_FOR = 1 days;

    // 발행사가 신분 확인(KYC)을 끝낸 주소. 은행이 계좌 만들 때 하는 고객 확인을 체인 밖에서 하고 결과만 올린다.
    mapping(address => bool) public isVerified;

    // 수사기관 요청이나 법원 명령으로 발행사가 막은 주소와 막은 시각
    mapping(address => bool) public isFrozen;
    mapping(address => uint256) public frozenAt;

    // 동결하고 이만큼 지나야 잔고를 태울 수 있다. 그 사이에 주인이 체인 밖에서 이의를 낼 수 있다.
    uint256 public constant DESTROY_WAIT = 7 days;

    // 하루에 찍을 수 있는 최대량(원). 발행사 키가 털려도 하루 피해를 여기까지로 묶는다.
    // 함수로 바꿀 수 있게 하면 키를 훔친 사람이 먼저 한도를 올려 버리니까 상수로 둔다.
    uint256 public constant DAILY_ISSUE_LIMIT = 100_000_000;

    // 오늘이 몇 번째 날인지(block.timestamp / 1 days)와 그날 찍은 양
    uint256 public issuedDay;
    uint256 public issuedToday;

    // 긴급 정지. 켜져 있으면 발행, 전송, 상환이 전부 멈춘다.
    bool public paused;
    uint256 public pausedAt;

    // 정지가 이만큼 넘게 이어지면 감사인이 아니어도 발행사(멀티시그)가 풀 수 있다.
    // 5단계에서는 감사인이 멈추고 안 풀면 영원히 멈춰 있었다.
    uint256 public constant AUDITOR_PAUSE_MAX = 3 days;

    constructor(address issuer, address auditor_) ERC20("KRW Stable", "KRWS") Ownable(issuer) {
        require(auditor_ != issuer, "AUDITOR_IS_ISSUER");
        auditor = auditor_;
    }

    // 원화는 1원 밑으로 안 쪼개지니까 소수점 자리를 0으로 둔다
    function decimals() public pure override returns (uint8) {
        return 0;
    }

    // 감사인이 은행 잔고를 확인하고 올린다. 잔고가 줄었으면 줄어든 숫자를 그대로 올린다.
    function reportReserve(uint256 amount) external {
        require(msg.sender == auditor, "ONLY_AUDITOR");
        reserve = amount;
        reserveUpdatedAt = block.timestamp;
        emit ReserveReported(amount, block.timestamp);
    }

    // 발행사가 KYC 결과를 올리거나 취소한다
    function setKyc(address account, bool verified) external onlyOwner {
        isVerified[account] = verified;
        emit KycUpdated(account, verified);
    }

    // 발행사가 주소를 동결한다. 동결된 주소는 보내기, 받기, 상환이 다 막힌다.
    function freeze(address account) external onlyOwner {
        require(!isFrozen[account], "ALREADY_FROZEN");
        isFrozen[account] = true;
        frozenAt[account] = block.timestamp;
        emit Frozen(account);
    }

    function unfreeze(address account) external onlyOwner {
        require(isFrozen[account], "NOT_FROZEN");
        isFrozen[account] = false;
        frozenAt[account] = 0;
        emit Unfrozen(account);
    }

    // 동결하고 7일이 지난 주소의 잔고를 태운다.
    // 동결 안 된 주소는 못 태우니까 1단계처럼 아무 지갑이나 지울 수는 없다.
    function destroyFrozenFunds(address account) external onlyOwner {
        require(!paused, "PAUSED");
        require(isFrozen[account], "NOT_FROZEN");
        require(block.timestamp >= frozenAt[account] + DESTROY_WAIT, "WAIT_NOT_OVER");
        uint256 amount = balanceOf(account);
        // _burn 을 쓰면 아래 _update 의 동결 검사에 걸려서 FROZEN 으로 실패한다.
        // 여기서는 검사를 건너뛰고 OpenZeppelin 원래 _update 를 바로 불러서 태운다. KYC가 취소된 주소도 같이 태울 수 있다.
        super._update(account, address(0), amount);
        emit FrozenFundsDestroyed(account, amount);
    }

    // 사고가 나면 발행사나 감사인 누구든 바로 멈춘다
    function pause() external {
        require(msg.sender == owner() || msg.sender == auditor, "NOT_ALLOWED");
        require(!paused, "ALREADY_PAUSED");
        paused = true;
        pausedAt = block.timestamp;
        emit Paused(msg.sender);
    }

    // 다시 켜는 건 감사인만 한다. 발행사 키를 훔친 사람이 정지를 바로 풀지 못하게.
    // 다만 3일이 지나도 감사인이 안 풀면 발행사도 풀 수 있다. 발행사가 멀티시그라서 키 하나 훔쳐서는 못 한다.
    function unpause() external {
        bool auditorStuck = msg.sender == owner() && block.timestamp >= pausedAt + AUDITOR_PAUSE_MAX;
        require(msg.sender == auditor || auditorStuck, "ONLY_AUDITOR");
        require(paused, "NOT_PAUSED");
        paused = false;
        emit Unpaused(msg.sender);
    }

    // 고객이 은행에 원화를 입금하면 발행사가 그만큼 찍어서 보내준다
    function issue(address to, uint256 amount) external onlyOwner {
        require(amount > 0, "ZERO_AMOUNT");
        require(block.timestamp <= reserveUpdatedAt + REPORT_VALID_FOR, "RESERVE_REPORT_OLD");
        // 이미 나간 양까지 더해서 준비금을 넘으면 안 된다
        require(totalSupply() + amount <= reserve, "NOT_ENOUGH_RESERVE");
        // 날이 바뀌었으면 오늘 찍은 양을 0부터 다시 센다
        uint256 today = block.timestamp / 1 days;
        if (today != issuedDay) {
            issuedDay = today;
            issuedToday = 0;
        }
        require(issuedToday + amount <= DAILY_ISSUE_LIMIT, "DAILY_LIMIT");
        issuedToday += amount;
        _mint(to, amount);
        emit Issued(to, amount);
    }

    // 보유자가 직접 태우고 상환 신청. 발행사는 이 이벤트를 보고 은행 계좌로 원화를 보낸다.
    function redeem(uint256 amount) external {
        require(amount > 0, "ZERO_AMOUNT");
        _burn(msg.sender, amount);
        redeemCount++;
        emit RedeemRequested(redeemCount, msg.sender, amount);
    }

    // 발행(_mint), 전송(transfer, transferFrom), 상환(_burn)이 전부 여기를 지난다.
    // 그래서 여기 한 군데서 보내는 쪽과 받는 쪽을 둘 다 확인한다.
    // 발행이면 from 이 0, 상환이면 to 가 0 이라 그쪽은 건너뛴다.
    function _update(address from, address to, uint256 value) internal override {
        require(!paused, "PAUSED");
        require(!isFrozen[from] && !isFrozen[to], "FROZEN");
        if (from != address(0)) {
            require(isVerified[from], "NOT_VERIFIED");
        }
        if (to != address(0)) {
            require(isVerified[to], "NOT_VERIFIED");
        }
        super._update(from, to, value);
    }
}
