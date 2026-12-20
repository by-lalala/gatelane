// Ambient declaration only: the DSH host provides @deepseek-ai/dsh-tools at runtime.
// Declaring it here keeps the root typecheck free of any dsh/Cordis dependency.
declare module '@deepseek-ai/dsh-tools' {
  export function defineTool<T = any>(options: any): T;
}
