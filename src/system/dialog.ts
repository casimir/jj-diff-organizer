import { open } from "@tauri-apps/plugin-dialog";

export const pickFolder = () => open({ directory: true });
