// Test fake: hidden workspaces whose tabs are created through the test's own `agents.create` mock, so a test that
// checks what an agent was created with keeps checking it after Botwise moved creation into workspaces. The tab's
// input gets the workspace's directory as `cwd`, as Paseo's own workspace creation does.
type Create = (input: never) => unknown;

export function withWorkspaces<T extends { agents: { create?: Create; [key: string]: unknown } }>(paseo: T): T & { workspaces: { create(input: { source: { path?: string; cwd?: string } }): Promise<{ id: string }>; ref(id: string): { refresh(): Promise<unknown>; agents: { create(input: Record<string, unknown>): unknown } } } } {
  const workspaces = new Map<string, { id: string; workspaceDirectory: string | null; metadata: unknown; archivingAt: null }>();
  let next = 0;
  return {
    ...paseo,
    workspaces: {
      create: async (input: { source: { path?: string; cwd?: string }; metadata?: unknown }) => {
        const id = `test-workspace-${++next}`;
        workspaces.set(id, { id, workspaceDirectory: input.source.path ?? input.source.cwd ?? null, metadata: input.metadata ?? null, archivingAt: null });
        return { id };
      },
      ref: (id: string) => ({
        refresh: async () => workspaces.get(id) ?? null,
        agents: { create: (input: Record<string, unknown>) => paseo.agents.create!({ ...input, cwd: workspaces.get(id)?.workspaceDirectory ?? undefined } as never) },
      }),
    },
  };
}
