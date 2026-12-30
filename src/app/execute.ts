import { useGraphStore } from "@/app/graph";
import { useHistoryStore } from "@/app/history";
import { useRunStore } from "@/app/run";
import type { JjCommand } from "@/core/command";
import { errorMessage } from "@/error";

export async function execute({ args, hunk }: JjCommand): Promise<void> {
  try {
    const run = await useRunStore.getState().run(args, hunk);
    if (run.exit_code !== 0) {
      useHistoryStore.getState().select(`failure-${run.id}`);
    }
  } catch (e) {
    useGraphStore.setState({ error: errorMessage(e) });
  }
}
