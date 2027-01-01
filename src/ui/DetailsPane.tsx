import { Group, Panel } from "react-resizable-panels";

import { useDiffStore } from "@/app/diff";
import { useIsReviewable, useSelectionStore } from "@/app/selection";
import { ErrorText } from "@/ui/components/ErrorText";
import { Handle } from "@/ui/components/Handle";
import { Hint } from "@/ui/components/Hint";
import { Spinner } from "@/ui/components/Spinner";
import { StatusBar } from "@/ui/components/StatusBar";
import { DiffSummary } from "@/ui/widgets/DiffSummary";
import { DiffView } from "@/ui/widgets/DiffView";
import { FileList } from "@/ui/widgets/FileList";
import { TrashZone } from "@/ui/widgets/TrashZone";

export function DetailsPane() {
  const selectedId = useSelectionStore((s) => s.selection?.change);
  const following = useSelectionStore((s) => s.following);

  return (
    <div className="relative h-full">
      {selectedId ? <Details /> : <div className="p-2 text-muted">Select a change in the graph.</div>}
      {following && (
        <div className="absolute inset-0 z-(--z-sticky) flex items-start gap-2 bg-canvas p-2 text-muted">
          <Spinner />
          Finding where the change went…
        </div>
      )}
      <TrashZone />
    </div>
  );
}

function Details() {
  const selectedId = useSelectionStore((s) => s.selection?.change);
  const files = useDiffStore((s) => s.files);
  const detailsError = useDiffStore((s) => s.detailsError);
  const loadedId = useDiffStore((s) => s.loadedId);
  const loading = loadedId !== selectedId && !detailsError;
  const reviewable = useIsReviewable();

  return (
    <div className="flex h-full flex-col">
      {detailsError && <ErrorText>{detailsError}</ErrorText>}
      <div className="min-h-0 flex-1">
        <Group orientation="horizontal">
          <Panel defaultSize="256px" minSize="15%">
            <div className="flex h-full flex-col">
              <DiffSummary files={files} reviewable={reviewable} />
              <div className="min-h-0 flex-1 overflow-auto">
                <FileList files={files} reviewable={reviewable} />
              </div>
            </div>
          </Panel>
          <Handle orientation="horizontal" />
          <Panel minSize="20%">
            {loading ? (
              <div className="flex h-full items-center justify-center">
                <div className="flex animate-delayed-appear">
                  <Spinner />
                </div>
              </div>
            ) : (
              <DiffView key={selectedId} files={files} reviewable={reviewable} />
            )}
          </Panel>
        </Group>
      </div>
      <StatusBar>
        <Hint keys={["j", "k"]}>navigate files</Hint>
        {reviewable && <Hint keys={["R"]}>review file</Hint>}
        <Hint keys={["c"]}>collapse file</Hint>
        <Hint keys={["[", "]"]}>navigate hunks</Hint>
        {reviewable && (
          <>
            <Hint keys={["u"]}>next unreviewed</Hint>
            <Hint keys={["Space"]}>review hunk</Hint>
          </>
        )}
      </StatusBar>
    </div>
  );
}
