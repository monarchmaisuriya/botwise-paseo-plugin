type Stoppable = { stop(): void | Promise<void> };

export async function stopPluginServices(runtime: Promise<Stoppable> | null, stores: Promise<{ connectors: Stoppable }> | null): Promise<void> {
  const results = await Promise.allSettled([
    runtime?.then((resolved) => resolved.stop()),
    stores?.then(({ connectors }) => connectors.stop()),
  ]);
  const failures = results.filter((result) => result.status === "rejected");
  if (failures.length) throw new AggregateError(failures.map((result) => result.reason), "Botwise service cleanup failed");
}
