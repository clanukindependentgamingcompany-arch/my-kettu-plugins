import { findByProps, findByStoreName } from "@vendetta/metro";
import { React, ReactNative } from "@vendetta/metro/common";
import { after, before } from "@vendetta/patcher";
import { storage } from "@vendetta/plugin";
import { Forms } from "@vendetta/ui/components";
import { findInReactTree } from "@vendetta/utils";
import Settings, { QuickEditSheet } from "./Settings";

export interface AvatarDecorationOverride {
  asset: string;
  skuId: string;
  name?: string;
}

export interface NameplateOverride {
  skuId: string;
  asset: string;
  label?: string;
  palette?: string;
}

export interface ProfileFrameOverride {
  skuId: string;
  id: string;
  asset?: string;
  name?: string;
}

export type MessageTagMode = "default" | "bot" | "system" | "none";

export interface UserOverride {
  // Display Name tab
  displayName?: string;
  usernameColor?: string;
  overrideRoleColors?: boolean;
  hideServerNicknames?: boolean;
  preferServerNicknames?: boolean;

  // Avatar tab
  avatarUrl?: string;
  useDefaultAvatar?: boolean;
  hideServerAvatars?: boolean;
  preferServerAvatar?: boolean;

  // Banner & Theme tab
  bannerUrl?: string;
  bannerColor?: string;
  overrideNitroTheme?: boolean;
  themePrimaryColor?: string;
  themeAccentColor?: string;
  hideServerBanners?: boolean;
  preferServerBanner?: boolean;

  // Profile & DM tab
  buryDm?: boolean;
  pronouns?: string;
  decorationUrl?: string;
  avatarDecoration?: AvatarDecorationOverride;
  profileEffectId?: string;
  profileEffectName?: string;
  nameplate?: NameplateOverride;
  profileFrame?: ProfileFrameOverride;
  messageTag?: MessageTagMode;

  // Legacy compatibility
  overrideServerNick?: boolean;
}

export interface ResolvedShopResult {
  ok: boolean;
  appliedLabels: string[];
  patch: Partial<UserOverride>;
  error?: string;
}

storage.overrides ??= {} as Record<string, UserOverride>;

const CUSTOM_DECOR_SKU = "999999999999999999";
const CUSTOM_DECOR_PREFIX = "custom_decor_";
const OFFICIAL_ASSET_REGEX = /^(a_)?[a-f0-9]{16,64}$/i;
const EDITOR_SHEET_KEY = "LocalProfileOverrideEditor";

const patches: (() => void)[] = [];
const patchedSheets = new WeakSet<Function>();

const userCloneCache = new Map<string, { raw: any; sig: string; clone: any }>();
const memberCloneCache = new Map<string, { raw: any; sig: string; clone: any }>();
const profileCloneCache = new Map<string, { raw: any; sig: string; clone: any }>();

// Referentially stable caches for DM list sorting so useStateFromStores never loops
let dmIdsCache: { raw: any; sig: string; result: any } | null = null;
let dmSortedCache: { raw: any; sig: string; result: any } | null = null;
let channelSortedCache: { raw: any; sig: string; result: any } | null = null;

export function clearOverrideCache() {
  userCloneCache.clear();
  memberCloneCache.clear();
  profileCloneCache.clear();
  dmIdsCache = null;
  dmSortedCache = null;
  channelSortedCache = null;

  // Gently prompt Flux stores to re-read patched values without requiring a restart
  const storeNames = [
    "UserStore",
    "GuildMemberStore",
    "UserProfileStore",
    "PrivateChannelSortStore",
  ];
  for (const name of storeNames) {
    try {
      findByStoreName(name)?.emitChange?.();
    } catch {
      // Ignore if store does not expose emitChange
    }
  }
}

export function normalizeHexColor(input?: string): string | undefined {
  if (!input) return undefined;
  const clean = input.trim().replace(/^#/, "");
  if (/^[0-9a-f]{3}$/i.test(clean)) {
    const expanded = clean
      .split("")
      .map((c) => c + c)
      .join("");
    return `#${expanded.toUpperCase()}`;
  }
  if (/^[0-9a-f]{6}$/i.test(clean)) {
    return `#${clean.toUpperCase()}`;
  }
  return undefined;
}

function hexToInt(hex?: string): number | undefined {
  const norm = normalizeHexColor(hex);
  if (!norm) return undefined;
  return parseInt(norm.slice(1), 16);
}

export function extractSkuId(input: string): string | undefined {
  const trimmed = input.trim();
  if (/^\d{17,20}$/.test(trimmed)) return trimmed;
  const match =
    trimmed.match(/itemSkuId=(\d{17,20})/i) ??
    trimmed.match(/sku[_-]?id=(\d{17,20})/i) ??
    trimmed.match(/\/shop\/(?:p|item|products?)\/(\d{17,20})/i) ??
    trimmed.match(/(\d{17,20})/);
  return match?.[1];
}

function getDefaultAvatarUrl(userId: string): string {
  const index = (parseInt(userId.slice(-2), 10) || 0) % 6;
  return `https://cdn.discordapp.com/embed/avatars/${index}.png`;
}

function safeClone<T extends object>(obj: T, changes: Record<string, any>): T {
  const descriptors = Object.getOwnPropertyDescriptors(obj);
  for (const key of Object.keys(changes)) {
    descriptors[key] = {
      value: changes[key],
      writable: true,
      enumerable: true,
      configurable: true,
    };
  }
  return Object.create(Object.getPrototypeOf(obj), descriptors);
}

function getUserIdFromTarget(target: any): string | undefined {
  if (!target) return undefined;
  if (typeof target === "string") return target;
  return target.id ?? target.userId;
}

function getOverride(target: any): UserOverride | undefined {
  const id = getUserIdFromTarget(target);
  if (!id) return undefined;
  return storage.overrides?.[id];
}

function getBuriedUserIds(): Set<string> {
  const set = new Set<string>();
  const overrides = storage.overrides as Record<string, UserOverride> | undefined;
  if (!overrides) return set;
  for (const [uid, entry] of Object.entries(overrides)) {
    if (entry?.buryDm) set.add(uid);
  }
  return set;
}

function isChannelBuried(
  channelOrId: any,
  buriedUsers: Set<string>,
  ChannelStore: any
): boolean {
  if (buriedUsers.size === 0 || !channelOrId) return false;
  const ch =
    typeof channelOrId === "string"
      ? ChannelStore?.getChannel?.(channelOrId)
      : channelOrId;
  if (!ch) return false;

  const recipients = ch.recipients ?? ch.rawRecipients;
  if (!Array.isArray(recipients) || recipients.length !== 1) return false;

  const r = recipients[0];
  const uid = typeof r === "string" ? r : r?.id;
  return Boolean(uid && buriedUsers.has(uid));
}

function reorderDmList(
  list: any[],
  ChannelStore: any,
  cacheRef: { raw: any; sig: string; result: any } | null
): { next: any[]; cache: { raw: any; sig: string; result: any } | null } {
  const buriedUsers = getBuriedUserIds();
  if (buriedUsers.size === 0) {
    return { next: list, cache: null };
  }

  const sig = Array.from(buriedUsers).sort().join(",");
  if (cacheRef && cacheRef.raw === list && cacheRef.sig === sig) {
    return { next: cacheRef.result, cache: cacheRef };
  }

  const normal: any[] = [];
  const buried: any[] = [];
  for (const item of list) {
    if (isChannelBuried(item, buriedUsers, ChannelStore)) {
      buried.push(item);
    } else {
      normal.push(item);
    }
  }

  const result = buried.length > 0 ? [...normal, ...buried] : list;
  return { next: result, cache: { raw: list, sig, result } };
}

function buildDecorationData(userId: string, override: UserOverride) {
  if (override.avatarDecoration?.asset) {
    return {
      asset: override.avatarDecoration.asset,
      skuId: override.avatarDecoration.skuId || "1144058522808614923",
    };
  }

  const val = override.decorationUrl?.trim();
  if (!val) return undefined;

  if (OFFICIAL_ASSET_REGEX.test(val)) {
    return { asset: val, skuId: "1144058522808614923" };
  }

  return {
    asset: `${CUSTOM_DECOR_PREFIX}${userId}`,
    skuId: CUSTOM_DECOR_SKU,
  };
}

function parseCollectibleProduct(product: any, fallbackSkuId: string): ResolvedShopResult {
  const patch: Partial<UserOverride> = {};
  const appliedLabels: string[] = [];

  if (!product || typeof product !== "object") {
    return { ok: false, appliedLabels, patch, error: "Empty product response" };
  }

  const collectedItems: Array<{ item: any; parentName?: string; parentSku?: string }> = [];

  const pushProduct = (prod: any) => {
    if (!prod || typeof prod !== "object") return;
    const pName = prod.name ?? prod.summary;
    const pSku = String(prod.sku_id ?? prod.skuId ?? fallbackSkuId);

    if (Array.isArray(prod.items)) {
      for (const item of prod.items) {
        collectedItems.push({ item, parentName: pName, parentSku: pSku });
      }
    }

    const bundled = prod.bundled_products ?? prod.bundledProducts;
    if (Array.isArray(bundled)) {
      for (const sub of bundled) pushProduct(sub);
    }
  };

  pushProduct(product);

  if (collectedItems.length === 0 && (product.asset || product.effects || product.palette)) {
    collectedItems.push({
      item: product,
      parentName: product.name,
      parentSku: String(product.sku_id ?? product.skuId ?? fallbackSkuId),
    });
  }

  for (const { item, parentName, parentSku } of collectedItems) {
    if (!item || typeof item !== "object") continue;
    const itemType = item.type;
    const itemSku = String(item.sku_id ?? item.skuId ?? parentSku ?? fallbackSkuId);
    const asset = typeof item.asset === "string" ? item.asset : undefined;
    const label = item.label ?? item.title ?? parentName;

    if (
      itemType === 2 ||
      (asset && asset.includes("nameplates/")) ||
      typeof item.palette === "string"
    ) {
      if (asset) {
        patch.nameplate = {
          skuId: itemSku,
          asset,
          label: label ?? "Shop Nameplate",
          palette: item.palette ?? "sky",
        };
        appliedLabels.push(`Nameplate: ${patch.nameplate.label}`);
        continue;
      }
    }

    if (
      itemType === 1 ||
      Array.isArray(item.effects) ||
      Boolean(item.thumbnailPreviewSrc ?? item.thumbnail_preview_src)
    ) {
      const effectId = String(
        item.id ?? item.profile_effect_id ?? item.profileEffectId ?? itemSku
      );
      patch.profileEffectId = effectId;
      patch.profileEffectName = label ?? effectId;
      appliedLabels.push(`Profile Effect: ${patch.profileEffectName}`);
      continue;
    }

    if (
      itemType === 0 ||
      (asset && !asset.includes("/") && OFFICIAL_ASSET_REGEX.test(asset))
    ) {
      if (asset) {
        patch.avatarDecoration = {
          asset,
          skuId: itemSku,
          name: label ?? asset,
        };
        patch.decorationUrl = undefined;
        appliedLabels.push(`Avatar Decoration: ${patch.avatarDecoration.name}`);
        continue;
      }
    }

    if (itemType === 3 || itemType === 4 || item.frame_id || item.frameId || asset) {
      patch.profileFrame = {
        skuId: itemSku,
        id: String(item.id ?? item.frame_id ?? item.frameId ?? itemSku),
        asset,
        name: label ?? itemSku,
      };
      appliedLabels.push(`Profile Frame: ${patch.profileFrame.name}`);
    }
  }

  if (appliedLabels.length === 0) {
    return {
      ok: false,
      appliedLabels,
      patch,
      error: "Shop item found, but no supported cosmetic fields were recognized",
    };
  }

  return { ok: true, appliedLabels, patch };
}

export async function resolveShopSku(input: string): Promise<ResolvedShopResult> {
  const skuId = extractSkuId(input);
  if (!skuId) {
    return {
      ok: false,
      appliedLabels: [],
      patch: {},
      error: "Paste a valid Discord shop link or 17–20 digit SKU ID",
    };
  }

  try {
    const storeNames = ["CollectiblesCategoryStore", "CollectiblesShopStore", "CollectiblesStore"];
    for (const storeName of storeNames) {
      const store = findByStoreName(storeName);
      const localProduct =
        store?.getProduct?.(skuId) ??
        store?.getProductBySkuId?.(skuId) ??
        store?.products?.get?.(skuId);
      if (localProduct) {
        const parsed = parseCollectibleProduct(localProduct, skuId);
        if (parsed.ok) return parsed;
      }
    }
  } catch {
    // Fall through to authenticated REST API
  }

  try {
    const http =
      findByProps("getAPIBaseURL", "get") ??
      findByProps("get", "post", "put", "patch", "del");

    if (!http?.get) {
      return {
        ok: false,
        appliedLabels: [],
        patch: {},
        error: "Could not locate Discord HTTP client to look up SKU",
      };
    }

    const res = await http.get({
      url: `/collectibles-products/${skuId}`,
      query: { include_bundles: true },
    });

    return parseCollectibleProduct(res?.body ?? res, skuId);
  } catch (err: any) {
    const status = err?.status ?? err?.body?.code;
    return {
      ok: false,
      appliedLabels: [],
      patch: {},
      error: status
        ? `Discord API returned ${status} for SKU ${skuId}`
        : `Failed to fetch SKU ${skuId}`,
    };
  }
}

export function copyCosmeticsFromUser(sourceUserId: string): Partial<UserOverride> | null {
  const cleanId = sourceUserId.trim();
  if (!/^\d{17,20}$/.test(cleanId)) return null;

  const UserStore = findByStoreName("UserStore");
  const UserProfileStore = findByStoreName("UserProfileStore");
  const SelectedGuildStore = findByStoreName("SelectedGuildStore");
  const GuildMemberStore = findByStoreName("GuildMemberStore");

  const user = UserStore?.getUser?.(cleanId);
  const profile = UserProfileStore?.getUserProfile?.(cleanId);
  const guildId = SelectedGuildStore?.getGuildId?.();
  const member = guildId ? GuildMemberStore?.getMember?.(guildId, cleanId) : null;
  const guildProfile = guildId
    ? UserProfileStore?.getGuildMemberProfile?.(cleanId, guildId)
    : null;

  const patch: Partial<UserOverride> = {};
  let foundAny = false;

  const decor = member?.avatarDecorationData ?? user?.avatarDecorationData;
  if (decor?.asset) {
    patch.avatarDecoration = {
      asset: decor.asset,
      skuId: String(decor.skuId ?? "1144058522808614923"),
      name: `Copied (${decor.asset.slice(0, 10)}...)`,
    };
    patch.decorationUrl = undefined;
    foundAny = true;
  }

  const effectId =
    guildProfile?.profileEffectId ??
    guildProfile?.profileEffect?.id ??
    profile?.profileEffectId ??
    profile?.profileEffect?.id;
  if (effectId) {
    patch.profileEffectId = String(effectId);
    patch.profileEffectName = `Copied (${effectId})`;
    foundAny = true;
  }

  const nameplate = member?.collectibles?.nameplate ?? user?.collectibles?.nameplate;
  if (nameplate?.asset) {
    patch.nameplate = {
      skuId: String(nameplate.skuId ?? "0"),
      asset: nameplate.asset,
      label: nameplate.label ?? "Copied Nameplate",
      palette: nameplate.palette ?? "sky",
    };
    foundAny = true;
  }

  const frame =
    guildProfile?.profileFrame ??
    profile?.profileFrame ??
    user?.collectibles?.profileFrame;
  if (frame?.skuId || frame?.id) {
    patch.profileFrame = {
      skuId: String(frame.skuId ?? frame.id),
      id: String(frame.id ?? frame.skuId),
      asset: frame.asset,
      name: "Copied Frame",
    };
    foundAny = true;
  }

  return foundAny ? patch : null;
}

function extractUserId(props: any): string | undefined {
  if (!props || typeof props !== "object") return undefined;
  if (typeof props.userId === "string") return props.userId;
  if (typeof props.user?.id === "string") return props.user.id;
  if (typeof props.member?.userId === "string") return props.member.userId;
  if (typeof props.message?.author?.id === "string") return props.message.author.id;
  if (Array.isArray(props.channel?.rawRecipients) && props.channel.rawRecipients.length === 1) {
    return props.channel.rawRecipients[0]?.id;
  }
  if (Array.isArray(props.channel?.recipients) && props.channel.recipients.length === 1) {
    return props.channel.recipients[0];
  }
  return undefined;
}

function resolveGuildAvatar(member: any, res: any, asSource: boolean) {
  const userId = getUserIdFromTarget(member);
  const override = getOverride(userId);
  if (!override || !userId) return res;

  if (override.useDefaultAvatar) {
    const def = getDefaultAvatarUrl(userId);
    return asSource ? { uri: def } : def;
  }

  const hasRealServerAvatar = Boolean(member?.avatar && member.avatar !== "custom_local_avatar");

  if (override.hideServerAvatars) {
    const custom = override.avatarUrl?.trim();
    if (custom) return asSource ? { uri: custom } : custom;
    return undefined;
  }

  if (override.preferServerAvatar && hasRealServerAvatar) {
    return res;
  }

  const custom = override.avatarUrl?.trim();
  if (custom) return asSource ? { uri: custom } : custom;

  return res;
}

export default {
  onLoad() {
    storage.overrides ??= {};

    const UserStore = findByStoreName("UserStore");
    const ChannelStore = findByStoreName("ChannelStore");
    const PrivateChannelSortStore = findByStoreName("PrivateChannelSortStore");

    // 0. Bury DM chats to the bottom of the DM list
    if (PrivateChannelSortStore?.getPrivateChannelIds) {
      patches.push(
        after("getPrivateChannelIds", PrivateChannelSortStore, (_, res) => {
          try {
            if (!Array.isArray(res)) return res;
            const { next, cache } = reorderDmList(res, ChannelStore, dmIdsCache);
            dmIdsCache = cache;
            return next;
          } catch {
            return res;
          }
        })
      );
    }

    if (PrivateChannelSortStore?.getSortedChannels) {
      patches.push(
        after("getSortedChannels", PrivateChannelSortStore, (_, res) => {
          try {
            if (!Array.isArray(res)) return res;
            const { next, cache } = reorderDmList(res, ChannelStore, dmSortedCache);
            dmSortedCache = cache;
            return next;
          } catch {
            return res;
          }
        })
      );
    }

    if (ChannelStore?.getSortedPrivateChannels) {
      patches.push(
        after("getSortedPrivateChannels", ChannelStore, (_, res) => {
          try {
            if (!Array.isArray(res)) return res;
            const { next, cache } = reorderDmList(res, ChannelStore, channelSortedCache);
            channelSortedCache = cache;
            return next;
          } catch {
            return res;
          }
        })
      );
    }

    // 1. Avatar URL & Source patches
    const avatarUrlMod = findByProps("getUserAvatarURL");
    const avatarSourceMod = findByProps("getUserAvatarSource");
    const guildAvatarUrlMod = findByProps("getGuildMemberAvatarURL");
    const guildAvatarSourceMod = findByProps("getGuildMemberAvatarSource");

    const hasAvatarPatch = Boolean(
      avatarUrlMod?.getUserAvatarURL || avatarSourceMod?.getUserAvatarSource
    );

    if (avatarUrlMod?.getUserAvatarURL) {
      patches.push(
        after("getUserAvatarURL", avatarUrlMod, ([user], res) => {
          try {
            const uid = getUserIdFromTarget(user);
            const override = getOverride(uid);
            if (!override || !uid) return res;
            if (override.useDefaultAvatar) return getDefaultAvatarUrl(uid);
            const url = override.avatarUrl?.trim();
            return url || res;
          } catch {
            return res;
          }
        })
      );
    }

    if (avatarSourceMod?.getUserAvatarSource) {
      patches.push(
        after("getUserAvatarSource", avatarSourceMod, ([user], res) => {
          try {
            const uid = getUserIdFromTarget(user);
            const override = getOverride(uid);
            if (!override || !uid) return res;
            if (override.useDefaultAvatar) return { uri: getDefaultAvatarUrl(uid) };
            const url = override.avatarUrl?.trim();
            return url ? { uri: url } : res;
          } catch {
            return res;
          }
        })
      );
    }

    if (guildAvatarUrlMod?.getGuildMemberAvatarURL) {
      patches.push(
        after("getGuildMemberAvatarURL", guildAvatarUrlMod, ([member], res) => {
          try {
            return resolveGuildAvatar(member, res, false);
          } catch {
            return res;
          }
        })
      );
    }

    if (guildAvatarSourceMod?.getGuildMemberAvatarSource) {
      patches.push(
        after("getGuildMemberAvatarSource", guildAvatarSourceMod, ([member], res) => {
          try {
            return resolveGuildAvatar(member, res, true);
          } catch {
            return res;
          }
        })
      );
    }

    // 2. Banner URL patches
    const bannerUrlMod = findByProps("getUserBannerURL");
    const guildBannerUrlMod = findByProps("getGuildMemberBannerURL");
    const hasBannerPatch = Boolean(bannerUrlMod?.getUserBannerURL);

    if (bannerUrlMod?.getUserBannerURL) {
      patches.push(
        after("getUserBannerURL", bannerUrlMod, ([arg], res) => {
          try {
            const override = getOverride(arg);
            const url = override?.bannerUrl?.trim();
            return url || res;
          } catch {
            return res;
          }
        })
      );
    }

    if (guildBannerUrlMod?.getGuildMemberBannerURL) {
      patches.push(
        after("getGuildMemberBannerURL", guildBannerUrlMod, ([arg], res) => {
          try {
            const override = getOverride(arg);
            if (!override) return res;
            if (override.hideServerBanners) {
              return override.bannerUrl?.trim() || undefined;
            }
            const hasRealServerBanner = Boolean(
              arg?.banner && arg.banner !== "custom_local_banner"
            );
            if (override.preferServerBanner && hasRealServerBanner) return res;
            return override.bannerUrl?.trim() || res;
          } catch {
            return res;
          }
        })
      );
    }

    // 3. Avatar Decoration URL resolver
    const decorUrlMod = findByProps("getAvatarDecorationURL");
    if (decorUrlMod?.getAvatarDecorationURL) {
      patches.push(
        after("getAvatarDecorationURL", decorUrlMod, (args, res) => {
          try {
            const decor = args[0]?.avatarDecoration ?? args[0];
            if (
              decor?.skuId === CUSTOM_DECOR_SKU &&
              typeof decor.asset === "string" &&
              decor.asset.startsWith(CUSTOM_DECOR_PREFIX)
            ) {
              const userId = decor.asset.slice(CUSTOM_DECOR_PREFIX.length);
              const customUrl = getOverride(userId)?.decorationUrl?.trim();
              if (customUrl) return customUrl;
            }
          } catch {
            // Fall back
          }
          return res;
        })
      );
    }

    // 4. UserStore.getUser patch
    if (UserStore?.getUser) {
      patches.push(
        after("getUser", UserStore, ([userId], user) => {
          try {
            if (!user || typeof user !== "object") return user;
            const override = getOverride(userId);
            if (!override) return user;

            const customName = override.displayName?.trim() || "";
            const customAvatar = override.avatarUrl?.trim() || "";
            const decorData = buildDecorationData(userId, override);
            const accentInt = hexToInt(override.bannerColor);
            const clearNitroNameStyle = Boolean(
              normalizeHexColor(override.usernameColor) && override.overrideRoleColors
            );
            const nameplate = override.nameplate;
            const frame = override.profileFrame;
            const tagMode = override.messageTag ?? "default";

            const sig = JSON.stringify([
              customName,
              Boolean(customAvatar),
              Boolean(override.useDefaultAvatar),
              decorData?.asset ?? "",
              decorData?.skuId ?? "",
              accentInt ?? "",
              clearNitroNameStyle,
              nameplate?.asset ?? "",
              frame?.id ?? "",
              tagMode,
            ]);

            const cached = userCloneCache.get(userId);
            if (cached && cached.raw === user && cached.sig === sig) {
              return cached.clone;
            }

            const changes: Record<string, any> = {};
            if (customName) changes.globalName = customName;

            if (override.useDefaultAvatar) {
              changes.avatar = null;
            } else if (customAvatar && !user.avatar && hasAvatarPatch) {
              changes.avatar = "custom_local_avatar";
            }

            if (accentInt !== undefined) {
              changes.accentColor = accentInt;
            }

            // Clear Nitro display name gradient/font style when forcing a custom username colour
            if (clearNitroNameStyle && "displayNameStyles" in user) {
              changes.displayNameStyles = null;
            }

            if (decorData) {
              changes.avatarDecorationData = decorData;
            }

            if (nameplate || frame) {
              const existingCollectibles =
                user.collectibles && typeof user.collectibles === "object"
                  ? user.collectibles
                  : {};
              changes.collectibles = {
                ...existingCollectibles,
                ...(nameplate ? { nameplate } : {}),
                ...(frame ? { profileFrame: frame } : {}),
              };
            }

            if (tagMode === "bot") {
              changes.bot = true;
              changes.system = false;
            } else if (tagMode === "system") {
              changes.bot = true;
              changes.system = true;
            } else if (tagMode === "none") {
              changes.bot = false;
              changes.system = false;
            }

            if (Object.keys(changes).length === 0) return user;

            const clone = safeClone(user, changes);
            userCloneCache.set(userId, { raw: user, sig, clone });
            return clone;
          } catch {
            return user;
          }
        })
      );
    }

    // 5. GuildMemberStore patches
    const GuildMemberStore = findByStoreName("GuildMemberStore");

    const shouldApplyNick = (override: UserOverride, realNick: any): string | null | undefined => {
      const customName = override.displayName?.trim();
      if (override.hideServerNicknames) {
        return customName || null;
      }
      if (override.preferServerNicknames && realNick) {
        return undefined;
      }
      if (override.overrideServerNick === false && realNick) {
        return undefined;
      }
      return customName || undefined;
    };

    if (GuildMemberStore?.getNick) {
      patches.push(
        after("getNick", GuildMemberStore, ([, userId], res) => {
          try {
            const override = getOverride(userId);
            if (!override) return res;
            const next = shouldApplyNick(override, res);
            return next === undefined ? res : next;
          } catch {
            return res;
          }
        })
      );
    }

    if (GuildMemberStore?.getMember) {
      patches.push(
        after("getMember", GuildMemberStore, ([guildId, userId], member) => {
          try {
            if (!member || typeof member !== "object") return member;
            const override = getOverride(userId);
            if (!override) return member;

            const nextNick = shouldApplyNick(override, member.nick);
            const normColor = normalizeHexColor(override.usernameColor);
            const applyColor = Boolean(
              normColor && (override.overrideRoleColors || !member.colorString)
            );
            const decorData = buildDecorationData(userId, override);
            const clearServerAvatar = Boolean(
              override.hideServerAvatars || override.useDefaultAvatar
            );
            const nameplate = override.nameplate;

            const sig = JSON.stringify([
              nextNick ?? "__keep__",
              applyColor ? normColor : "",
              decorData?.asset ?? "",
              clearServerAvatar,
              nameplate?.asset ?? "",
            ]);

            const key = `${guildId}:${userId}`;
            const cached = memberCloneCache.get(key);
            if (cached && cached.raw === member && cached.sig === sig) {
              return cached.clone;
            }

            const changes: Record<string, any> = {};
            if (nextNick !== undefined) changes.nick = nextNick;
            if (applyColor && normColor) {
              changes.colorString = normColor;
              changes.colorStrings = {
                primaryColor: normColor,
                secondaryColor: null,
                tertiaryColor: null,
              };
            }
            if (clearServerAvatar) {
              changes.avatar = null;
            }
            if (decorData) {
              changes.avatarDecorationData = decorData;
            }
            if (nameplate) {
              const existingCollectibles =
                member.collectibles && typeof member.collectibles === "object"
                  ? member.collectibles
                  : {};
              changes.collectibles = {
                ...existingCollectibles,
                nameplate,
              };
            }

            if (Object.keys(changes).length === 0) return member;

            const clone = safeClone(member, changes);
            memberCloneCache.set(key, { raw: member, sig, clone });
            return clone;
          } catch {
            return member;
          }
        })
      );
    }

    // 6. UserProfileStore patches (banners, Nitro themeColors override, pronouns, effects, frames)
    const UserProfileStore = findByStoreName("UserProfileStore");

    const patchProfileObject = (
      cacheKey: string,
      userId: string,
      profile: any,
      isGuildProfile: boolean
    ) => {
      if (!profile || typeof profile !== "object") return profile;
      const override = getOverride(userId);
      if (!override) return profile;

      const pronouns = override.pronouns?.trim() || "";
      const bannerUrl = override.bannerUrl?.trim() || "";
      const accentInt = hexToInt(override.bannerColor);
      const themePrimaryInt = hexToInt(override.themePrimaryColor);
      const themeAccentInt = hexToInt(override.themeAccentColor);
      const hasCustomTheme = themePrimaryInt !== undefined || themeAccentInt !== undefined;
      const stripNitroTheme = Boolean(override.overrideNitroTheme && !hasCustomTheme);
      const effectId = override.profileEffectId?.trim() || "";
      const frame = override.profileFrame;

      const sig = JSON.stringify([
        pronouns,
        Boolean(bannerUrl),
        Boolean(override.hideServerBanners),
        Boolean(override.preferServerBanner),
        accentInt ?? "",
        themePrimaryInt ?? "",
        themeAccentInt ?? "",
        stripNitroTheme,
        effectId,
        frame?.id ?? "",
      ]);

      const cached = profileCloneCache.get(cacheKey);
      if (cached && cached.raw === profile && cached.sig === sig) {
        return cached.clone;
      }

      const changes: Record<string, any> = {};
      if (pronouns) changes.pronouns = pronouns;

      if (isGuildProfile && override.hideServerBanners) {
        changes.banner = null;
      } else if (bannerUrl && hasBannerPatch) {
        const keepGuildBanner =
          isGuildProfile && override.preferServerBanner && Boolean(profile.banner);
        if (!keepGuildBanner && !profile.banner) {
          changes.banner = "custom_local_banner";
        }
      }

      if (accentInt !== undefined) {
        changes.accentColor = accentInt;
      }

      // Override or strip Nitro 2-colour Profile Themes
      if (hasCustomTheme) {
        const p = themePrimaryInt ?? themeAccentInt!;
        const a = themeAccentInt ?? themePrimaryInt!;
        changes.themeColors = [p, a];
      } else if (stripNitroTheme) {
        changes.themeColors = null;
      }

      if (effectId) {
        changes.profileEffectId = effectId;
        changes.profileEffect = { id: effectId };
      }

      if (frame) {
        changes.profileFrame = frame;
      }

      if (Object.keys(changes).length === 0) return profile;

      const clone = safeClone(profile, changes);
      profileCloneCache.set(cacheKey, { raw: profile, sig, clone });
      return clone;
    };

    if (UserProfileStore?.getUserProfile) {
      patches.push(
        after("getUserProfile", UserProfileStore, ([userId], profile) => {
          try {
            return patchProfileObject(`u:${userId}`, userId, profile, false);
          } catch {
            return profile;
          }
        })
      );
    }

    if (UserProfileStore?.getGuildMemberProfile) {
      patches.push(
        after("getGuildMemberProfile", UserProfileStore, ([userId, guildId], profile) => {
          try {
            return patchProfileObject(`g:${guildId}:${userId}`, userId, profile, true);
          } catch {
            return profile;
          }
        })
      );
    }

    // 7. Long-press / profile menu "Edit Local Profile" button
    const LazyActionSheet = findByProps("openLazy", "hideActionSheet");
    const ActionSheetRow = findByProps("ActionSheetRow")?.ActionSheetRow;
    const FormRow = Forms?.FormRow;

    if (LazyActionSheet?.openLazy) {
      let lastSheetUserId: string | undefined;

      patches.push(
        before("openLazy", LazyActionSheet, ([component, key, sheetProps]) => {
          try {
            if (key === EDITOR_SHEET_KEY) return;

            const sheetUserId = extractUserId(sheetProps);
            const keyName = String(key ?? "");
            if (
              !sheetUserId ||
              !/(user|profile|member|message|longpress|dm|channel|overflow)/i.test(keyName)
            ) {
              return;
            }

            lastSheetUserId = sheetUserId;

            component?.then?.((instance: any) => {
              if (!instance) return;

              const isMemo =
                typeof instance.default === "object" &&
                typeof instance.default?.type === "function";
              const targetObj = isMemo ? instance.default : instance;
              const targetKey = isMemo ? "type" : "default";
              const targetFn = targetObj?.[targetKey];

              if (typeof targetFn !== "function" || patchedSheets.has(targetFn)) return;
              patchedSheets.add(targetFn);

              patches.push(
                after(targetKey, targetObj, (args, res) => {
                  try {
                    const uid = extractUserId(args?.[0]) ?? lastSheetUserId;
                    if (!uid || !res) return;

                    const rowContainer = findInReactTree(res, (node: any) => {
                      const kids = node?.props?.children;
                      if (!Array.isArray(kids) || Object.isFrozen(kids)) return false;
                      return kids.some(
                        (c: any) =>
                          (ActionSheetRow && c?.type === ActionSheetRow) ||
                          c?.type?.name === "ActionSheetRow" ||
                          c?.type?.displayName === "ActionSheetRow" ||
                          (FormRow && c?.type === FormRow) ||
                          typeof c?.props?.label === "string"
                      );
                    });

                    if (!rowContainer) return;

                    const alreadyAdded = rowContainer.props.children.some(
                      (c: any) => c?.key === "local-profile-override-btn"
                    );
                    if (alreadyAdded) return;

                    const RowComponent = ActionSheetRow ?? FormRow;
                    if (!RowComponent) return;

                    const openEditor = () => {
                      LazyActionSheet.hideActionSheet?.();
                      setTimeout(() => {
                        LazyActionSheet.openLazy(
                          Promise.resolve({ default: QuickEditSheet }),
                          EDITOR_SHEET_KEY,
                          { userId: uid }
                        );
                      }, 150);
                    };

                    rowContainer.props.children.push(
                      React.createElement(RowComponent, {
                        key: "local-profile-override-btn",
                        label: "Edit Local Profile",
                        onPress: openEditor,
                      })
                    );
                  } catch {
                    // Never crash Discord menus
                  }
                })
              );
            });
          } catch {
            // Never block openLazy
          }
        })
      );
    );
    }

    // 8. Prefetch custom images and force an immediate UI refresh on startup
    try {
      const overrides = storage.overrides as Record<string, UserOverride> | undefined;
      if (overrides && ReactNative?.Image?.prefetch) {
        for (const entry of Object.values(overrides)) {
          for (const url of [entry?.avatarUrl, entry?.bannerUrl, entry?.decorationUrl]) {
            if (url && /^https?:\/\//i.test(url.trim())) {
              Promise.resolve(ReactNative.Image.prefetch(url.trim())).catch(() => {});
            }
          }
        }
      }
    } catch {
      // Ignore prefetch errors
    }

    clearOverrideCache();
    setTimeout(() => clearOverrideCache(), 400);
  },

  onUnload() {
    for (const unpatch of patches) unpatch();
    patches.length = 0;
    clearOverrideCache();
  },

  settings: Settings,
};
