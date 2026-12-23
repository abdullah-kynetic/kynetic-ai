"use server";
import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { forbidden, redirect } from "next/navigation";
import { decideAdminAccess } from "@/server/admin";
import { setClientRoiSource } from "@/server/agency/client-roi";
import { AppError } from "@/server/errors";
import { isViewingAs } from "../../../view-as-guard";

export async function linkRoiAuditAction(tenantId: string, form: FormData) {
  const access = await decideAdminAccess(await headers());
  if (access.kind !== "ok" || access.role !== "admin") forbidden();
  if (await isViewingAs(access.user)) forbidden();
  const kind = String(form.get("kind") ?? "");
  const id = String(form.get("auditId") ?? "").trim();
  const back = `/admin/clients/${tenantId}/roi`;
  try {
    await setClientRoiSource(
      { userId: access.user.id, role: access.role },
      tenantId,
      kind === "deal" ? { dealId: id } : { prospectId: id },
    );
  } catch (err) {
    if (err instanceof AppError) redirect(`${back}?error=${err.code}`);
    throw err;
  }
  revalidatePath(back);
  redirect(back);
}
