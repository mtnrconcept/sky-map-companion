import { useEffect, useState } from "react";
import type { User } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import { DATABASE_CONFIGURED } from "@/lib/database";

export function useAuth() {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!DATABASE_CONFIGURED) {
      setLoading(false);
      return;
    }
    const { data } = supabase.auth.onAuthStateChange((_e, session) => {
      setUser(session?.user ?? null);
      setLoading(false);
    });
    supabase.auth.getSession().then(
      ({ data: s }) => {
        setUser(s.session?.user ?? null);
        setLoading(false);
      },
      () => setLoading(false),
    );
    return () => data.subscription.unsubscribe();
  }, []);

  return { user, loading };
}
