// 내 컴퓨터에서 서버를 켤 때 쓰는 파일. Vercel 은 index.js 만 읽는다.
import express from 'express';
import { PGlite } from '@electric-sql/pglite';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createApp } from './lib/app.js';

const here = path => fileURLToPath(new URL(path, import.meta.url));
// DATABASE_URL 이 없으면 data 폴더에 저장되는 PGlite 를 DB 로 쓴다. 체인마다 폴더를 따로 둔다.
const local = (process.env.RPC_URL || '').includes('127.0.0.1');
mkdirSync(here('./data'), { recursive: true });
const db = process.env.DATABASE_URL ? undefined : new PGlite(here(local ? './data/pglite-anvil' : './data/pglite'));

const app = createApp(process.env, { db });
// Vercel 에서는 public 폴더가 정적 파일로 나간다. 내 컴퓨터에서는 express 가 대신 내보낸다.
app.use(express.static(here('./public')));

const port = Number(process.env.PORT || 3000);
app.listen(port, '127.0.0.1', () => console.log(`KRWS 충전소 http://localhost:${port}`));
