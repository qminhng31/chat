import { randomUUID } from "crypto"
import { buildDetailTextForSearch } from "./activity-detail"

export type AuditAction =
    | "ADD_LISTING_MANAGER"
    | "ADD_LISTING_AGENT"
    | "REMOVE_LISTING_MANAGER"
    | "REMOVE_LISTING_AGENT"
    | "UPDATE_MANAGER_PERMISSIONS"
    | "ADD_LISTING"

export const AUDIT_ACTION_LABEL: Record<string, string> = {
    ADD_LISTING_MANAGER: "Thêm quản lý",
    ADD_LISTING_AGENT: "Thêm môi giới",
    REMOVE_LISTING_MANAGER: "Xóa quản lý",
    REMOVE_LISTING_AGENT: "Xóa môi giới",
    UPDATE_MANAGER_PERMISSIONS: "Cập nhật quyền quản lý",
    ADD_LISTING: "Thêm nhà",
}

type ActorType = "USER" | "SYSTEM"

function safeJsonStringify(payload: any) {
    if (payload === undefined) return null
    try {
        return JSON.stringify(payload)
    } catch {
        try {
            return JSON.stringify(String(payload))
        } catch {
            return null
        }
    }
}

function normalizeSearchText(input: any): string | null {
    const s = String(input ?? "")
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/đ/g, "d")
        .replace(/Đ/g, "D")
        .toLowerCase()
        .trim()
        .replace(/\s+/g, " ")

    return s.length ? s : null
}

export type AuditWriteInput = {
    traceId?: string
    actorType: ActorType
    actorUserCode?: string | null
    actorFullName?: string | null
    actorRoleOnListing?: string | null
    listingId?: number | null

    action: string
    actionLabel?: string
    entityType: string
    entityId?: number | null

    payload?: any
}

export function getAuditActionLabel(action: string): string {
    return AUDIT_ACTION_LABEL[action] ?? action
}

export async function writeAudit(trxOrDb: any, input: AuditWriteInput) {
    const traceId = input.traceId || randomUUID()

    const actionLabel =
        input.actionLabel ??
        AUDIT_ACTION_LABEL[input.action] ??
        input.action

    const detailRaw = input.payload
        ? buildDetailTextForSearch(input.action, input.payload)
        : null

    await trxOrDb("audit_logs").insert({
        trace_id: traceId,
        actor_type: input.actorType,
        actor_user_code: input.actorUserCode ?? null,
        actor_full_name: input.actorFullName ?? null,
        actor_role_on_listing: input.actorRoleOnListing ?? null,
        listing_id: input.listingId ?? null,

        action: input.action,
        action_label: actionLabel,
        entity_type: input.entityType,
        entity_id: input.entityId ?? null,

        payload_json: safeJsonStringify(input.payload),

        detail_search: normalizeSearchText(detailRaw),
        actor_user_code_search: normalizeSearchText(input.actorUserCode),
        actor_full_name_search: normalizeSearchText(input.actorFullName),
        action_label_search: normalizeSearchText(actionLabel),
    })
}