import "server-only";
import { prisma } from "@/lib/prisma";
import { normalizePhone, sendWA } from "@/lib/whatsapp";
import { loadBroadcastSettings } from "@/lib/broadcastSettings.server";
import { buildKeywordRegex, renderBroadcastTemplate, type BroadcastRuntimeSettings } from "@/lib/broadcastSettings";
import { getFonnteKeyForDevice } from "@/lib/getFonnteKey";

type MatchedLead = {
  id: string;
  name: string;
  businessName: string;
  whatsapp: string;
  waOptInStatus: "UNKNOWN" | "OPTED_IN" | "OPTED_OUT";
  doNotContact: boolean;
  outreachStage: "QUEUED" | "OPENER_SENT" | "CONVERSING" | "READY" | "STOPPED" | null;
};

function phoneCandidates(raw: string): string[] {
  const normalized = normalizePhone(raw.replace(/@.+$/, ""));
  const local = normalized.startsWith("62") ? `0${normalized.slice(2)}` : normalized;
  const withoutCountry = normalized.startsWith("62") ? normalized.slice(2) : normalized;
  return [...new Set([raw, normalized, local, withoutCountry].filter(Boolean))];
}

function buildOptInPromoMessage(lead: MatchedLead, settings: BroadcastRuntimeSettings): string {
  return renderBroadcastTemplate(settings.optInPromoTemplate, lead, settings);
}

function buildOptOutReplyMessage(lead: MatchedLead, settings: BroadcastRuntimeSettings): string {
  return renderBroadcastTemplate(settings.optOutReplyTemplate, lead, settings);
}

function uniqueByPhone(leads: MatchedLead[]): MatchedLead[] {
  const seen = new Set<string>();
  return leads.filter((lead) => {
    const phone = normalizePhone(lead.whatsapp);
    if (seen.has(phone)) return false;
    seen.add(phone);
    return true;
  });
}

export async function findLeadsBySender(sender: string): Promise<MatchedLead[]> {
  const candidates = phoneCandidates(sender);
  const normalizedSender = normalizePhone(sender);
  const lastDigits = normalizedSender.slice(-8);
  const possibleLeads = await prisma.lead.findMany({
    where: {
      OR: [
        { whatsapp: { in: candidates } },
        ...(lastDigits ? [{ whatsapp: { contains: lastDigits } }] : []),
      ],
    },
    select: {
      id: true,
      name: true,
      businessName: true,
      whatsapp: true,
      waOptInStatus: true,
      doNotContact: true,
      outreachStage: true,
    },
  });

  const matched = possibleLeads.filter((lead) => {
    const normalizedLead = normalizePhone(lead.whatsapp);
    return candidates.includes(lead.whatsapp) || normalizedLead === normalizedSender;
  });

  // Only fall back to fuzzy last-8-digit matching when there is no exact match —
  // otherwise a different lead that merely shares the last 8 digits could be
  // wrongly opted-in/out alongside the real sender.
  if (matched.length > 0) return matched;

  return possibleLeads.filter((lead) => {
    const normalizedLead = normalizePhone(lead.whatsapp);
    return lastDigits.length >= 8 && normalizedLead.endsWith(lastDigits);
  });
}

/**
 * Handle an inbound WhatsApp text: opt-in/opt-out keyword detection, lead
 * consent update and optional auto-reply. Shared by the Fonnte and wa-gateway
 * webhooks. `source` prefixes `waOptInSource` (e.g. `fonnte_webhook:broadcast:ID`).
 */
export async function handleInboundText(input: {
  text: string;
  sender: string;
  deviceNumber: string;
  source: string;
  logTag: string;
}): Promise<Record<string, unknown>> {
  const { sender, deviceNumber, source, logTag } = input;
  const normalizedText = input.text.trim();
  const settings = await loadBroadcastSettings();
  const isOptOut = buildKeywordRegex(settings.optOutKeywords).test(normalizedText);
  const isOptIn = buildKeywordRegex(settings.optInKeywords).test(normalizedText);
  if (!isOptOut && !isOptIn) {
    return { ok: true, optedIn: false, optedOut: false };
  }

  const leads = await findLeadsBySender(sender);
  const leadIds = leads.map((lead) => lead.id);

  if (leadIds.length === 0) {
    console.warn(`[${logTag}] Lead not found`, { sender: normalizePhone(sender), text: normalizedText.slice(0, 30) });
    return { ok: true, optedIn: false, optedOut: false, reason: "lead_not_found" };
  }

  if (isOptOut) {
    const leadsToAutoReply = uniqueByPhone(leads);

    await prisma.lead.updateMany({
      where: { id: { in: leadIds } },
      data: {
        waOptInStatus:  "OPTED_OUT",
        waOptOutAt:     new Date(),
        waOptOutReason: normalizedText.slice(0, 100),
        doNotContact:   true,
      },
    });

    // Resolve the device-specific API key so the reply comes from the same number
    const deviceApiKey = await getFonnteKeyForDevice(deviceNumber);

    const autoReplies = settings.autoReplyOptOut
      ? await Promise.all(
          leadsToAutoReply.map(async (lead) => ({
            leadId: lead.id,
            sent:   await sendWA(sender, buildOptOutReplyMessage(lead, settings), deviceApiKey),
          })),
        )
      : [];
    const autoReplySent = autoReplies.filter((reply) => reply.sent).length;

    return {
      ok: true,
      optedOut: true,
      count: leadIds.length,
      autoReply: {
        attempted: autoReplies.length,
        sent:      autoReplySent,
        failed:    autoReplies.length - autoReplySent,
      },
    };
  }

  const leadsToAutoReply = uniqueByPhone(
    leads.filter((lead) => lead.waOptInStatus !== "OPTED_IN" || lead.doNotContact),
  );

  // Try to find the last broadcast that was sent to this lead for conversion tracking
  const lastBroadcastRecipient = await prisma.broadcastRecipient.findFirst({
    where: {
      leadId: { in: leadIds },
      status: { in: ["QUEUED", "SENT"] },
    },
    orderBy: { createdAt: "desc" },
    select: { broadcastId: true },
  });
  const optInSource = lastBroadcastRecipient
    ? `${source}:broadcast:${lastBroadcastRecipient.broadcastId}`
    : source;

  await prisma.lead.updateMany({
    where: { id: { in: leadIds } },
    data: {
      waOptInStatus:  "OPTED_IN",
      waOptInAt:      new Date(),
      waOptInSource:  optInSource,
      waOptOutAt:     null,
      waOptOutReason: null,
      doNotContact:   false,
    },
  });

  // Resolve the device-specific API key so the reply comes from the same number
  const deviceApiKey = await getFonnteKeyForDevice(deviceNumber);

  // A lead mid-conversation with the AI replier ("ok", "iya"…) must not also get the promo template.
  const inAiConversation = leads.some((l) => l.outreachStage === "OPENER_SENT" || l.outreachStage === "CONVERSING");
  const autoReplies = settings.autoReplyOptIn && !inAiConversation
    ? await Promise.all(
        leadsToAutoReply.map(async (lead) => ({
          leadId: lead.id,
          sent:   await sendWA(sender, buildOptInPromoMessage(lead, settings), deviceApiKey),
        })),
      )
    : [];

  const autoReplySent = autoReplies.filter((reply) => reply.sent).length;

  return {
    ok: true,
    optedIn: true,
    count: leadIds.length,
    autoReply: {
      attempted: autoReplies.length,
      sent:      autoReplySent,
      failed:    autoReplies.length - autoReplySent,
    },
  };
}
