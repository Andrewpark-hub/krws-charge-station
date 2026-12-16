// Vercel 이 읽는 파일. Express 앱을 default 로 내보내면 Vercel 이 함수 하나로 올린다.
// public 폴더의 HTML, CSS, JS 는 이 함수를 거치지 않고 Vercel 이 정적 파일로 내보낸다.
// https://vercel.com/docs/frameworks/backend/express (2026-12-16 확인)
import express from 'express';
import { createApp } from './lib/app.js';

const app = express();
app.use(createApp(process.env));
export default app;
