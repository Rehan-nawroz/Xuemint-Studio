import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { AcpClient, AcpRpcError } from '../src/acp/client.js';

const fakeAgent = fileURLToPath(new URL('./fixtures/fake-agent.mjs', import.meta.url));

describe('AcpClient', () => {
  it('matches a response split across two reads and dispatches a request', async () => {
    const client = new AcpClient(process.execPath, [fakeAgent]);
    try {
      const answer = client.request('initialize', { protocolVersion: 1, clientCapabilities: {} });
      await expect(answer).resolves.toMatchObject({ agentCapabilities: { loadSession: false } });
      const seen: string[] = [];
      client.onRequest('session/request_permission', async () => ({ outcome: { outcome: 'selected', optionId: 'allow' } }));
      client.onNotification('session/update', (params) => {
        seen.push((params.update as { sessionUpdate: string }).sessionUpdate);
      });
      await expect(client.request('session/prompt', { sessionId: 's1', prompt: [{ type: 'text', text: 'hi' }] }))
        .resolves.toMatchObject({ stopReason: 'end_turn' });
      expect(seen).toContain('agent_message_chunk');
    } finally {
      await client.close();
    }
  });

  it('rejects a pending request with the stderr tail when the child exits', async () => {
    const client = new AcpClient(process.execPath, ['-e', 'process.stderr.write("no agent here"); process.exit(3)']);
    await expect(client.request('initialize', {})).rejects.toThrow(/code 3.*no agent here/s);
    await client.close();
  });

  it('surfaces a JSON-RPC error and stays usable for the next request', async () => {
    const client = new AcpClient(process.execPath, [fakeAgent]);
    try {
      await expect(client.request('initialize', {})).resolves.toBeTruthy();
      await expect(client.request('session/new', {})).rejects.toBeInstanceOf(AcpRpcError);
      await expect(client.request('session/new', { cwd: process.cwd() })).resolves.toMatchObject({ sessionId: 's1' });
    } finally {
      await client.close();
    }
  });

  it('answers an unknown agent request with method not found', async () => {
    const client = new AcpClient(process.execPath, [fakeAgent]);
    try {
      await client.request('initialize', {});
      const seen: string[] = [];
      client.onRequest('session/request_permission', () => {
        seen.push('permission');
        return { outcome: { outcome: 'selected', optionId: 'allow' } };
      });
      await client.request('session/prompt', { sessionId: 's1', prompt: [] });
      expect(seen).toEqual(['permission']);
    } finally {
      await client.close();
    }
  });
});
