#!/usr/bin/env node
import { openDb } from '../src/db.mjs';
import { ingestGmail } from '../src/ingest-gmail.mjs';

const db = openDb();
const r = await ingestGmail(db, { log: (m) => console.log(new Date().toISOString(), m) });
console.log('DONE', JSON.stringify(r));
