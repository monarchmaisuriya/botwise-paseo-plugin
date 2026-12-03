export async function deleteBotAndReturnHome({ remove, openHome, refresh }: { remove(): Promise<unknown>; openHome(): void; refresh(): Promise<unknown> }): Promise<void> {
  await remove();
  openHome();
  await refresh();
}
