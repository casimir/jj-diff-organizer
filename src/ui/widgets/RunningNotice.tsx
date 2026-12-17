import { useRunStore } from "@/store/run";
import { Spinner } from "@/ui/components/Spinner";

export function RunningNotice() {
  const command = useRunStore((s) => s.command);
  if (!command) return null;

  return (
    <div className="fixed right-3 bottom-3 z-(--z-overlay) flex max-w-md items-center gap-2 rounded bg-canvas px-3 py-2 shadow-xl ring-(length:--indicator-width) ring-command">
      <Spinner />
      <span className="truncate font-mono">{command}</span>
    </div>
  );
}
