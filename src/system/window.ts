import { getCurrentWindow } from "@tauri-apps/api/window";

import { IS_MAC } from "@/system/platform";
import type { Theme } from "@/types";

export const onWindowFocused = (handler: () => void) =>
  getCurrentWindow().onFocusChanged(({ payload: focused }) => focused && handler());

export async function applyTheme(theme: Theme | null): Promise<void> {
  const win = getCurrentWindow();
  await win.setTheme(theme);
  if (theme === null && !IS_MAC) {
    const system = await win.theme();
    if (system) {
      await win.setTheme(system);
    }
  }
}
