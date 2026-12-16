// Vercel 이 읽는 파일. Express 앱을 default 로 내보내면 Vercel 이 함수 하나로 올린다.
// public 폴더의 HTML, CSS, JS 는 이 함수를 거치지 않고 Vercel 이 정적 파일로 내보낸다.
// https://vercel.com/docs/frameworks/backend/express (2026-12-16 확인)
import express from 'express';
import { createApp } from './lib/app.js';

const app = express();
try {
  app.use(createApp(process.env));
} catch (error) {
  // 환경 변수가 빠졌으면 흰 오류 화면 대신 무엇이 빠졌는지 글로 보여 준다.
  console.error(error.message);
  app.use((_req, res) => res.status(503).json({ message: '서버 설정을 확인하세요. ' + error.message }));
}
export default app;
