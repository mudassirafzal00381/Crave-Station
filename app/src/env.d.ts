declare const __SUPABASE_URL__: string;
declare const __SUPABASE_KEY__: string;
declare const __BRAND_DEFAULTS__: Record<string, unknown>;

declare module '*.png?inline' { const dataUrl: string; export default dataUrl; }
