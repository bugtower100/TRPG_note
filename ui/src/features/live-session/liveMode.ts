import { createContext } from 'react';

// Only a mounted GM session may request the focused shell.
export const LiveModeContext = createContext<(active: boolean) => void>(() => {});
