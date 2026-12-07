import type { KnowledgeGateway } from './knowledgeGateway.ts';
import type { MoleculeCandidate } from '../types/discovery.ts';

export interface McpRpcContext {
  actor: string;
  role: string;
  croPartner: string;
  traceId?: string;
  allowedPipelines: string[] | null;
  molecules: MoleculeCandidate[];
  knowledgeGateway: KnowledgeGateway;
}

export interface McpRpcResponse {
  status: number;
  body: Record<string, unknown>;
}

export const MCP_SERVER_INFO = {
  protocolVersion: '2024-11-05',
  capabilities: { tools: {} },
  serverInfo: {
    name: 'nexpharma-mcp-server',
    version: '0.2.0',
  },
} as const;

export function resolveMcpTargetSpaces(
  args: Record<string, unknown>,
  molecules: MoleculeCandidate[],
): string[] {
  const targets = new Set<string>();
  if (typeof args.spaceId === 'string' && args.spaceId.trim()) {
    targets.add(args.spaceId.trim());
  }
  if (typeof args.projectId === 'string' && args.projectId.trim()) {
    targets.add(args.projectId.trim());
  }
  const molIds: string[] = [];
  if (typeof args.moleculeId === 'string' && args.moleculeId.trim()) {
    molIds.push(args.moleculeId.trim());
  }
  if (Array.isArray(args.moleculeIds)) {
    for (const id of args.moleculeIds) {
      if (typeof id === 'string' && id.trim()) molIds.push(id.trim());
    }
  }
  for (const molId of molIds) {
    const found = molecules.find((m) => m.id === molId);
    if (found) targets.add(found.projectId);
  }
  return Array.from(targets);
}

function parseToolArguments(raw: unknown): { ok: true; args: Record<string, unknown> } | { ok: false; message: string } {
  if (raw === undefined || raw === null) {
    return { ok: true, args: {} };
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return { ok: true, args: {} };
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return { ok: true, args: parsed as Record<string, unknown> };
      }
      return { ok: false, message: 'tools/call arguments JSON string must decode to an object' };
    } catch {
      return { ok: false, message: 'tools/call arguments string is not valid JSON' };
    }
  }
  if (typeof raw === 'object' && !Array.isArray(raw)) {
    return { ok: true, args: raw as Record<string, unknown> };
  }
  return { ok: false, message: 'tools/call arguments must be a JSON object' };
}

export function buildMcpRpcGetDescriptor(knowledgeGateway: KnowledgeGateway): Record<string, unknown> {
  return {
    jsonrpc: '2.0',
    id: null,
    result: {
      ...MCP_SERVER_INFO,
      endpoint: '/api/mcp/rpc',
      transport: 'http-jsonrpc',
      methods: [
        'initialize',
        'notifications/initialized',
        'ping',
        'tools/list',
        'tools/call',
        'resources/list',
        'prompts/list',
      ],
      toolCount: knowledgeGateway.getMcpJsonRpcToolDefinitions().length,
    },
  };
}

export function handleMcpJsonRpcRequest(rawBody: unknown, ctx: McpRpcContext): McpRpcResponse {
  if (!rawBody || typeof rawBody !== 'object' || Array.isArray(rawBody)) {
    return {
      status: 400,
      body: {
        jsonrpc: '2.0',
        id: null,
        error: { code: -32600, message: 'Invalid JSON-RPC 2.0 Request' },
      },
    };
  }

  const body = rawBody as Record<string, unknown>;
  const rpcId =
    typeof body.id === 'string' || typeof body.id === 'number' || body.id === null
      ? body.id
      : null;

  if (body.jsonrpc !== '2.0' || typeof body.method !== 'string' || !body.method.trim()) {
    return {
      status: 400,
      body: {
        jsonrpc: '2.0',
        id: rpcId,
        error: { code: -32600, message: 'Invalid JSON-RPC 2.0 Request' },
      },
    };
  }

  const method = body.method.trim();
  const params =
    body.params && typeof body.params === 'object' && !Array.isArray(body.params)
      ? (body.params as Record<string, unknown>)
      : {};

  try {
    if (method === 'initialize') {
      return {
        status: 200,
        body: {
          jsonrpc: '2.0',
          id: rpcId,
          result: {
            ...MCP_SERVER_INFO,
          },
        },
      };
    }

    // Return a non-empty JSON-RPC 2.0 result for MCP lifecycle notifications (instead of 204 empty body)
    // so HTTP JSON-RPC clients checking `payload.result` never fail with "empty result".
    if (method === 'notifications/initialized' || method.startsWith('notifications/')) {
      return {
        status: 200,
        body: {
          jsonrpc: '2.0',
          id: rpcId,
          result: {
            acknowledged: true,
            ok: true,
            method,
          },
        },
      };
    }

    if (method === 'ping') {
      return {
        status: 200,
        body: {
          jsonrpc: '2.0',
          id: rpcId,
          result: {
            ok: true,
            pong: true,
          },
        },
      };
    }

    if (method === 'resources/list') {
      return {
        status: 200,
        body: {
          jsonrpc: '2.0',
          id: rpcId,
          result: {
            resources: [],
          },
        },
      };
    }

    if (method === 'prompts/list') {
      return {
        status: 200,
        body: {
          jsonrpc: '2.0',
          id: rpcId,
          result: {
            prompts: [],
          },
        },
      };
    }

    if (method === 'logging/setLevel') {
      return {
        status: 200,
        body: {
          jsonrpc: '2.0',
          id: rpcId,
          result: {
            ok: true,
          },
        },
      };
    }

    if (method === 'tools/list') {
      return {
        status: 200,
        body: {
          jsonrpc: '2.0',
          id: rpcId,
          result: {
            tools: ctx.knowledgeGateway.getMcpJsonRpcToolDefinitions(),
          },
        },
      };
    }

    if (method === 'tools/call') {
      const rawToolName =
        typeof params.name === 'string' && params.name.trim()
          ? params.name.trim()
          : typeof params.toolName === 'string' && params.toolName.trim()
            ? params.toolName.trim()
            : '';

      const parsedArgs = parseToolArguments(
        params.arguments !== undefined ? params.arguments : params.args,
      );
      if (!parsedArgs.ok) {
        return {
          status: 400,
          body: {
            jsonrpc: '2.0',
            id: rpcId,
            error: { code: -32602, message: parsedArgs.message },
          },
        };
      }
      const toolArgs = parsedArgs.args;

      if (ctx.role === '外部 CRO') {
        const denied = ctx.knowledgeGateway.recordCroAccessDenied({
          spaceIdOrProjectId:
            typeof toolArgs.spaceId === 'string'
              ? toolArgs.spaceId
              : typeof toolArgs.projectId === 'string'
                ? toolArgs.projectId
                : 'SPC-KRAS-G12D',
          actor: ctx.actor,
          croPartner: ctx.croPartner,
          action: `MCP-RPC:${rawToolName || 'call'}`,
          traceId: ctx.traceId,
        });
        return {
          status: 403,
          body: {
            jsonrpc: '2.0',
            id: rpcId,
            error: { code: -32003, message: denied.body.message, data: denied.body },
          },
        };
      }

      if (!rawToolName) {
        return {
          status: 400,
          body: {
            jsonrpc: '2.0',
            id: rpcId,
            error: { code: -32602, message: 'Missing required params.name for tools/call' },
          },
        };
      }

      if (ctx.allowedPipelines) {
        const targetSpaces = resolveMcpTargetSpaces(toolArgs, ctx.molecules);
        for (const target of targetSpaces) {
          const acl = ctx.knowledgeGateway.checkPipelineAccess({
            spaceIdOrProjectId: target,
            allowedPipelines: ctx.allowedPipelines,
            actor: ctx.actor,
            role: ctx.role,
            targetId: `${rawToolName}:${target}`,
            traceId: ctx.traceId,
            channel: 'OpenBot-MCP-JSONRPC',
          });
          if (!acl.allowed) {
            return {
              status: 403,
              body: {
                jsonrpc: '2.0',
                id: rpcId,
                error: {
                  code: -32003,
                  message: String(acl.body.message || 'Forbidden'),
                  data: acl.body,
                },
              },
            };
          }
        }
      }

      const invokeRes = ctx.knowledgeGateway.invokeMcpTool({
        toolName: rawToolName,
        args: toolArgs,
        actor: ctx.actor,
        role: ctx.role,
        molecules: ctx.molecules,
        traceId: ctx.traceId,
      });

      if (invokeRes.status < 200 || invokeRes.status >= 300) {
        const rpcCode = invokeRes.status === 403 || invokeRes.status === 409 ? -32003 : -32602;
        return {
          status: invokeRes.status,
          body: {
            jsonrpc: '2.0',
            id: rpcId,
            error: {
              code: rpcCode,
              message: (invokeRes.body as { message?: string }).message || 'Tool execution failed',
              data: invokeRes.body,
            },
          },
        };
      }

      const safeBody =
        invokeRes.body && typeof invokeRes.body === 'object'
          ? invokeRes.body
          : { toolName: rawToolName, result: invokeRes.body ?? {} };

      return {
        status: 200,
        body: {
          jsonrpc: '2.0',
          id: rpcId,
          result: {
            content: [{ type: 'text', text: JSON.stringify(safeBody, null, 2) }],
            structuredContent: safeBody,
            isError: false,
          },
        },
      };
    }

    return {
      status: 404,
      body: {
        jsonrpc: '2.0',
        id: rpcId,
        error: { code: -32601, message: `Method not found: ${method}` },
      },
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Internal MCP RPC error';
    return {
      status: 500,
      body: {
        jsonrpc: '2.0',
        id: rpcId,
        error: { code: -32603, message },
      },
    };
  }
}
