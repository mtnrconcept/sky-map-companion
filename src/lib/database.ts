/** Faux quand le site est construit sans clés : la carte marche, les comptes non. */
export const DATABASE_CONFIGURED = Boolean(
  import.meta.env["VITE_SUPABASE_URL"] && import.meta.env["VITE_SUPABASE_PUBLISHABLE_KEY"],
);
