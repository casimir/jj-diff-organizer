import { useRunStore } from "@/store/run";
import { useSyncStore } from "@/store/sync";
import { Spinner } from "@/ui/components/Spinner";

export function ActivityNotice() {
  const command = useRunStore((s) => s.command);
  const refreshing = useSyncStore((s) => s.refreshing);
  if (!command && !refreshing) return null;

  return (
    <div className="fixed right-3 bottom-3 z-(--z-overlay) flex max-w-md items-center gap-2 rounded bg-canvas px-3 py-2 shadow-xl ring-(length:--indicator-width) ring-command">
      <Spinner />
      {command ? <span className="truncate font-mono">{command}</span> : "Refreshing…"}
    </div>
  );
}
