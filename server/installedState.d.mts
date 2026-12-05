export function readInstalledState(client: {
  query(text: string): Promise<{ rows?: Array<Record<string, unknown>> }>;
}): Promise<{ installed: boolean; hasAdmin: boolean }>;
