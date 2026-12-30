import { useMemo, useState } from "react";

import { useGraphStore } from "@/app/graph";
import { useSelectionStore } from "@/app/selection";
import { GRAPH_GROUP, rowHandler } from "@/core/dnd/targets/row";
import { layoutGraph } from "@/core/layout";
import { ErrorText } from "@/ui/components/ErrorText";
import { Header } from "@/ui/components/Header";
import { Hint } from "@/ui/components/Hint";
import { StatusBar } from "@/ui/components/StatusBar";
import { TextInput } from "@/ui/components/TextInput";
import { useDropGroup } from "@/ui/hooks/useDropTarget";
import { MOD } from "@/ui/keys";
import { GraphRow } from "@/ui/widgets/GraphRow";

const selectChange = (changeId: string) => useSelectionStore.getState().selectChange(changeId);

export function GraphPane() {
  const changes = useGraphStore((s) => s.changes);
  const error = useGraphStore((s) => s.error);
  const selectedId = useSelectionStore((s) => s.selection?.change);
  const layout = useMemo(() => layoutGraph(changes), [changes]);
  const targets = useMemo(() => layout.rows.map((row) => ({ row, handler: rowHandler(row.change) })), [layout]);
  const handlers = useMemo(() => targets.map((target) => target.handler), [targets]);
  const group = useDropGroup(GRAPH_GROUP, handlers);

  return (
    <div data-pane="graph" tabIndex={-1} className="flex h-full flex-col outline-none">
      <Header>
        <RevsetInput />
      </Header>
      {error && <ErrorText className="border-b border-danger">{error}</ErrorText>}
      <div
        {...group}
        className="min-h-0 flex-1 overflow-auto"
      >
        {targets.map(({ row, handler }) => (
          <GraphRow
            key={row.change.commit_id}
            row={row}
            handler={handler}
            laneCount={layout.laneCount}
            selected={row.change.change_id === selectedId}
            onSelect={selectChange}
          />
        ))}
      </div>
      <StatusBar>
        <Hint keys={["n", "p"]}>navigate changes</Hint>
        <Hint keys={["@"]}>working copy</Hint>
        <Hint keys={[`${MOD}+1`]}>focus</Hint>
      </StatusBar>
    </div>
  );
}

function RevsetInput() {
  const [value, setValue] = useState("");
  return (
    <TextInput
      className="min-w-0 flex-1"
      placeholder="Default from revsets.log"
      value={value}
      onChange={(e) => setValue(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          const revset = value.trim();
          setValue(revset);
          void useGraphStore.getState().setRevset(revset);
        }
      }}
    />
  );
}
