import { useEffect, useState } from "react";
import { Group, Panel } from "react-resizable-panels";

import { RepoStatus, useRepoStore } from "@/app/repo";
import { useSettingsStore } from "@/app/settings";
import { errorMessage } from "@/error";
import { DetailsPane } from "@/ui/DetailsPane";
import { DragLayer } from "@/ui/DragLayer";
import { GraphPane } from "@/ui/GraphPane";
import { HistoryPane } from "@/ui/HistoryPane";
import { TerminalPane } from "@/ui/TerminalPane";
import { WelcomePage } from "@/ui/WelcomePage";
import { ErrorText } from "@/ui/components/ErrorText";
import { Handle } from "@/ui/components/Handle";
import { handleKey } from "@/ui/keys";
import { ActivityNotice } from "@/ui/widgets/ActivityNotice";

export function App() {
  const loaded = useSettingsStore((s) => s.loaded);
  const repoStatus = useRepoStore((s) => s.status);
  const repoFatal = useRepoStore((s) => s.fatal);
  const [startupError, setStartupError] = useState<string | null>(null);

  useEffect(() => {
    useSettingsStore
      .getState()
      .init()
      .then(() => useRepoStore.getState().start())
      .catch((e) => setStartupError(errorMessage(e)));
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (handleKey(e)) e.preventDefault();
    };
    window.addEventListener("keydown", onKey, { capture: true });
    return () => window.removeEventListener("keydown", onKey, { capture: true });
  }, []);

  const fatal = startupError ?? repoFatal;
  if (fatal) return <ErrorText>{fatal}</ErrorText>;
  if (!loaded || repoStatus === RepoStatus.Pending) return null;
  if (repoStatus === RepoStatus.Welcome) return <WelcomePage />;

  return (
    <>
      <DragLayer>
        <Group orientation="vertical" className="h-full">
          <Panel defaultSize="62%" minSize="15%">
            <Group orientation="horizontal">
              <Panel defaultSize="384px" minSize="15%">
                <GraphPane />
              </Panel>
              <Handle orientation="horizontal" />
              <Panel minSize="15%">
                <DetailsPane />
              </Panel>
            </Group>
          </Panel>
          <Handle orientation="vertical" />
          <Panel minSize="10%">
            <Group orientation="horizontal">
              <Panel defaultSize="62%" minSize="20%">
                <TerminalPane />
              </Panel>
              <Handle orientation="horizontal" />
              <Panel minSize="15%">
                <HistoryPane />
              </Panel>
            </Group>
          </Panel>
        </Group>
      </DragLayer>
      <ActivityNotice />
    </>
  );
}
