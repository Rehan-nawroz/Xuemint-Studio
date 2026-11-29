#!/usr/bin/env node
/* A tiny ACP agent for desktop tests: split responses, one notification, one permission request. */
import { createInterface } from 'node:readline';

const lines = createInterface({ input: process.stdin });
const pending = new Map();
let nextId = 500;

function send(message, split = false) {
  if (!split) {
    process.stdout.write(`${JSON.stringify(message)}\n`);
    return;
  }
  const text = `${JSON.stringify(message)}\n`;
  const cut = Math.max(1, Math.floor(text.length / 2));
  process.stdout.write(text.slice(0, cut));
  setTimeout(() => process.stdout.write(text.slice(cut)), 5);
}

function request(method, params) {
  const id = nextId++;
  send({ jsonrpc: '2.0', id, method, params });
  return new Promise((resolve, reject) => pending.set(id, { resolve, reject }));
}

lines.on('line', (line) => {
  let message;
  try { message = JSON.parse(line); } catch { return; }
  if (message.id !== undefined && (message.result !== undefined || message.error !== undefined) && message.method === undefined) {
    const waiter = pending.get(message.id);
    if (waiter === undefined) return;
    pending.delete(message.id);
    if (message.error !== undefined) waiter.reject(new Error(message.error.message));
    else waiter.resolve(message.result);
    return;
  }
  if (message.method === 'initialize') {
    send({
      jsonrpc: '2.0',
      id: message.id,
      result: { protocolVersion: 1, agentCapabilities: { loadSession: false, mcpCapabilities: { http: true } } },
    }, true);
    return;
  }
  if (message.method === 'session/new') {
    if (message.params?.cwd === undefined) {
      send({ jsonrpc: '2.0', id: message.id, error: { code: -32602, message: 'cwd is required' } });
      return;
    }
    send({ jsonrpc: '2.0', id: message.id, result: { sessionId: 's1' } });
    return;
  }
  if (message.method === 'session/prompt') {
    send({
      jsonrpc: '2.0',
      method: 'session/update',
      params: {
        sessionId: 's1',
        update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Hello from the fake agent.' } },
      },
    });
    request('session/request_permission', {
      sessionId: 's1',
      toolCall: { toolCallId: 'call_1', title: 'Apply the edit' },
      options: [
        { optionId: 'allow', name: 'Allow once', kind: 'allow_once' },
        { optionId: 'deny', name: 'Reject', kind: 'reject_once' },
      ],
    }).then(() => {
      send({ jsonrpc: '2.0', id: message.id, result: { stopReason: 'end_turn' } });
    });
    return;
  }
  if (message.method === 'session/cancel') {
    send({ jsonrpc: '2.0', id: message.id, result: {} });
    return;
  }
  if (message.id !== undefined) {
    send({ jsonrpc: '2.0', id: message.id, error: { code: -32601, message: `unknown method ${message.method}` } });
  }
});

process.stdin.on('end', () => process.exit(0));
