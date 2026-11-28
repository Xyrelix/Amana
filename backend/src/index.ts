import express, { type NextFunction, type Request, type Response } from "express";
import { anchorFromEnv } from "./anchor.js";
import {
  addRequest, addVault, getRequest, getVault, listRequests, transitionRequest,
  type RequestStatus,
} from "./db.js";

const app = express();
const anchor = anchorFromEnv();

app.use(express.json());
app.use((req, res, next) => {
  res.header("Access-Control-Allow-Origin", process.env.CORS_ORIGIN ?? "http://localhost:3000");
  res.header("Access-Control-Allow-Headers", "Content-Type");
  res.header("Access-Control-Allow-Methods", "GET,POST,PATCH,OPTIONS");
  if (req.method === "OPTIONS") return void res.sendStatus(204);
  next();
});

class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

const ADDR = /^[GC][A-Z2-7]{55}$/;
const INT = /^[1-9][0-9]{0,37}$/; // positive integer, fits i128
const HEX32 = /^[0-9a-f]{64}$/i;

const str = (v: unknown, name: string, re: RegExp) => {
  if (typeof v !== "string" || !re.test(v)) throw new HttpError(400, `invalid ${name}`);
  return v;
};

app.get("/health", (_req, res) => void res.json({ ok: true }));

app.post("/vaults", (req, res) => {
  const id = str(req.body?.id, "id", /^C[A-Z2-7]{55}$/);
  const sender = str(req.body?.sender, "sender", /^G[A-Z2-7]{55}$/);
  const recipientKey = str(req.body?.recipientKey, "recipientKey", HEX32).toLowerCase();
  if (getVault(id)) throw new HttpError(409, "vault already registered");
  addVault(id, sender, recipientKey);
  res.status(201).json(getVault(id));
});

// ponytail: rules, balance and spent-per-rule come from chain reads (rule_of/spent_of); add with the relayer's RPC client
app.get("/vaults/:id", (req, res) => {
  const vault = getVault(req.params.id);
  if (!vault) throw new HttpError(404, "vault not found");
  res.json(vault);
});

app.post("/requests", (req, res) => {
  const vault = str(req.body?.vault, "vault", /^C[A-Z2-7]{55}$/);
  const payee = str(req.body?.payee, "payee", ADDR);
  const amount = str(req.body?.amount, "amount", INT);
  const note = typeof req.body?.note === "string" ? req.body.note.slice(0, 280) : null;
  if (!getVault(vault)) throw new HttpError(404, "vault not found");
  res.status(201).json(getRequest(addRequest(vault, payee, amount, note)));
});

app.get("/requests", (req, res) => {
  const vault = str(req.query.vault, "vault", /^C[A-Z2-7]{55}$/);
  const status = req.query.status;
  if (status !== undefined && !["pending", "approved", "declined", "used"].includes(String(status)))
    throw new HttpError(400, "invalid status");
  res.json(listRequests(vault, status as RequestStatus | undefined));
});

app.get("/requests/:id", (req, res) => {
  const request = getRequest(Number(req.params.id));
  if (!request) throw new HttpError(404, "request not found");
  res.json(request);
});

// pending -> approved | declined (sender), approved -> used (recipient after paying)
const NEXT: Record<string, RequestStatus[]> = {
  approved: ["pending"],
  declined: ["pending"],
  used: ["approved"],
};

// ponytail: no sender authentication yet; require a signed Freighter message before production
app.patch("/requests/:id", (req, res) => {
  const id = Number(req.params.id);
  const to = req.body?.status as string;
  const from = NEXT[to];
  if (!Number.isInteger(id) || !from) throw new HttpError(400, "invalid status");
  if (!getRequest(id)) throw new HttpError(404, "request not found");
  if (!transitionRequest(id, from[0], to as RequestStatus))
    throw new HttpError(409, `request is not ${from[0]}`);
  res.json(getRequest(id));
});

app.post("/cashout", async (req, res) => {
  const account = str(req.body?.account, "account", /^G[A-Z2-7]{55}$/);
  const asset = str(req.body?.asset, "asset", /^[A-Za-z0-9]{1,12}$/);
  const amount = str(req.body?.amount, "amount", INT);
  res.status(201).json(await anchor.startWithdrawal({ account, asset, amount }));
});

app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof HttpError) return void res.status(err.status).json({ error: err.message });
  if (err instanceof SyntaxError) return void res.status(400).json({ error: "invalid JSON" });
  console.error(err);
  res.status(500).json({ error: "internal error" });
});

const port = Number(process.env.PORT ?? 4000);
app.listen(port, () => console.log(`amana backend on :${port}`));
