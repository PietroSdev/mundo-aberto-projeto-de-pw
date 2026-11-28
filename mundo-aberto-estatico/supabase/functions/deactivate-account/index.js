import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function reply(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return reply(405, { error: "Método não permitido." });

  const authorization = request.headers.get("Authorization") || "";
  const token = authorization.replace(/^Bearer\s+/i, "");
  if (!token) return reply(401, { error: "Entre na conta para continuar." });

  let confirmation = "";
  try {
    const body = await request.json();
    confirmation = body?.confirm;
  } catch {
    return reply(400, { error: "Confirmação inválida." });
  }
  if (confirmation !== "DESATIVAR") return reply(400, { error: "Confirme digitando DESATIVAR." });

  const url = Deno.env.get("SUPABASE_URL");
  const namedKey = (pluralName, legacyNames) => {
    const raw = Deno.env.get(pluralName);
    if (raw) {
      try { return JSON.parse(raw)?.default; } catch { return undefined; }
    }
    return legacyNames.map(name => Deno.env.get(name)).find(Boolean);
  };
  const publicKey = namedKey("SUPABASE_PUBLISHABLE_KEYS", ["SUPABASE_ANON_KEY", "SUPABASE_PUBLISHABLE_KEY"]);
  const serviceKey = namedKey("SUPABASE_SECRET_KEYS", ["SUPABASE_SERVICE_ROLE_KEY", "SUPABASE_SECRET_KEY"]);
  if (!url || !publicKey || !serviceKey) return reply(500, { error: "A função precisa das chaves do projeto Supabase." });

  const userClient = createClient(url, publicKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: { user }, error: userError } = await userClient.auth.getUser(token);
  if (userError || !user) return reply(401, { error: "Sessão inválida. Entre novamente." });

  const adminClient = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { error: favoritesError } = await adminClient.from("favoritos").delete().eq("user_id", user.id);
  if (favoritesError) return reply(500, { error: "Não foi possível remover os favoritos da conta." });

  const { error: deleteError } = await adminClient.auth.admin.deleteUser(user.id);
  if (deleteError) return reply(500, { error: "Não foi possível encerrar a conta. Tente novamente." });

  return reply(200, { status: "desativada" });
});
