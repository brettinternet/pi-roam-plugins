// Declares the plugin's name maker so every facet and contract shares one namespace without import cycles.

import { plugin } from "@earendil-works/pi-roam/v1";

/** Maker of every name declared by brettinternet.assistant. */
export const assistantPlugin = plugin("brettinternet.assistant");
