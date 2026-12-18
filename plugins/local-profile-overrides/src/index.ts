import { findByProps, findByStoreName } from "@vendetta/metro";
import { after } from "@vendetta/patcher";
import { storage } from "@vendetta/plugin";
import Settings from "./Settings";

export interface UserOverride {
  avatarUrl?: string; // https://, data:image/...;base64,..., or file://
  displayName?: string;
  overrideServerNick?: boolean;
  decorationUrl?: string; // Image URL/data URI OR official Discord asset hash (e.g. a_...)
  profileEffectId?: string; // Optional official Discord Profile Effect ID
}

storage.overrides ??= {} as Record<string, UserOverride>;

const CUSTOM_DECOR_SKU = "999999999999999999";
const CUSTOM_DECOR_PREFIX = "custom_decor_";
const OFFICIAL_ASSET_REGEX = /^(a_)?[a-f0-9]{16,64}$/i;

const patches: (() => void)[] = [];

// Cache cloned objects so Flux store reads stay referentially stable
const userCloneCache = new Map<string, { raw: any; sig: string; clone: any }>();
const memberCloneCache = new Map<string, { raw: any; sig: string; clone: any }>();
const profileCloneCache = new Map<string, { raw: any; sig: string; clone: any }>();

export function clearOverrideCache() {
  userCloneCache.clear();
  memberCloneCache.clear();
  profileCloneCache.clear();
}

function getOverride(target: any): UserOverride | undefined {
  const id = typeof target === "string" ? target : target?.id ?? target?.userId;
  if (!id) return undefined;
  return storage.overrides?.[id];
}

function buildDecorationData(userId: string, rawInput?: string) {
  const val = rawInput?.trim();
  if (!val) return undefined;

  // Official Discord decoration asset hash (lets Discord fetch from its own CDN)
  if (OFFICIAL_ASSET_REGEX.test(val)) {
    return { asset: val, skuId: "1144058522808614923" };
  }

  // Custom URL / base64 data URI (intercepted by our getAvatarDecorationURL patch)
  return {
    asset: `${CUSTOM_DECOR_PREFIX}${userId}`,
    skuId: CUSTOM_DECOR_SKU,
  };
}

export default {
  onLoad() {
    storage.overrides ??= {};

    // 1. Patch global & server client-side PFPs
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
          const url = getOverride(user)?.avatarUrl?.trim();
          return url || res;
        })
      );
    }

    if (avatarSourceMod?.getUserAvatarSource) {
      patches.push(
        after("getUserAvatarSource", avatarSourceMod, ([user], res) => {
          const url = getOverride(user)?.avatarUrl?.trim();
          return url ? { uri: url } : res;
        })
      );
    }

    if (guildAvatarUrlMod?.getGuildMemberAvatarURL) {
      patches.push(
        after("getGuildMemberAvatarURL", guildAvatarUrlMod, ([member], res) => {
          const url = getOverride(member)?.avatarUrl?.trim();
          return url || res;
        })
      );
    }

    if (guildAvatarSourceMod?.getGuildMemberAvatarSource) {
      patches.push(
        after("getGuildMemberAvatarSource", guildAvatarSourceMod, ([member], res) => {
          const url = getOverride(member)?.avatarUrl?.trim();
          return url ? { uri: url } : res;
        })
      );
    }

    // 2. Patch avatar decoration URL resolver for custom decoration images
    const decorUrlMod = findByProps("getAvatarDecorationURL");
    if (decorUrlMod?.getAvatarDecorationURL) {
      patches.push(
        after("getAvatarDecorationURL", decorUrlMod, (args, res) => {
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
          return res;
        })
      );
    }

    // 3. Patch UserStore for display names, default-avatar bypass, and avatar decorations
    const UserStore = findByStoreName("UserStore");
    if (UserStore?.getUser) {
      patches.push(
        after("getUser", UserStore, ([userId], user) => {
          if (!user) return user;
          const override = getOverride(userId);
          if (!override) return user;

          const customName = override.displayName?.trim() || "";
          const customAvatar = override.avatarUrl?.trim() || "";
          const customDecor = override.decorationUrl?.trim() || "";

          if (!customName && !customAvatar && !customDecor) return user;

          const sig = `${customName}|${Boolean(customAvatar)}|${customDecor}`;
          const cached = userCloneCache.get(userId);
          if (cached && cached.raw === user && cached.sig === sig) {
            return cached.clone;
          }

          const changes: Record<string, any> = {};
          if (customName) changes.globalName = customName;
          // Ensure users without an uploaded avatar still hit getUserAvatarURL
          if (customAvatar && !user.avatar && hasAvatarPatch) {
            changes.avatar = "custom_local_avatar";
          }
          if (customDecor) {
            changes.avatarDecorationData = buildDecorationData(userId, customDecor);
          }

          const clone = Object.assign(
            Object.create(Object.getPrototypeOf(user)),
            user,
            changes
          );

          userCloneCache.set(userId, { raw: user, sig, clone });
          return clone;
        })
      );
    }

    // 4. Patch GuildMemberStore for server nicknames & per-server decorations
    const GuildMemberStore = findByStoreName("GuildMemberStore");
    if (GuildMemberStore?.getNick) {
      patches.push(
        after("getNick", GuildMemberStore, ([, userId], res) => {
          const override = getOverride(userId);
          if (override?.overrideServerNick && override.displayName?.trim()) {
            return override.displayName.trim();
          }
          return res;
        })
      );
    }

    if (GuildMemberStore?.getMember) {
      patches.push(
        after("getMember", GuildMemberStore, ([guildId, userId], member) => {
          if (!member) return member;
          const override = getOverride(userId);
          if (!override) return member;

          const customName = override.overrideServerNick
            ? override.displayName?.trim() || ""
            : "";
          const customDecor = override.decorationUrl?.trim() || "";

          if (!customName && !customDecor) return member;

          const key = `${guildId}:${userId}`;
          const sig = `${customName}|${customDecor}`;
          const cached = memberCloneCache.get(key);
          if (cached && cached.raw === member && cached.sig === sig) {
            return cached.clone;
          }

          const changes: Record<string, any> = {};
          if (customName) changes.nick = customName;
          if (customDecor) {
            changes.avatarDecorationData = buildDecorationData(userId, customDecor);
          }

          const clone = Object.assign(
            Object.create(Object.getPrototypeOf(member)),
            member,
            changes
          );

          memberCloneCache.set(key, { raw: member, sig, clone });
          return clone;
        })
      );
    }

    // 5. Patch UserProfileStore for optional Profile Effects (full-card overlays)
    const UserProfileStore = findByStoreName("UserProfileStore");
    if (UserProfileStore?.getUserProfile) {
      patches.push(
        after("getUserProfile", UserProfileStore, ([userId], profile) => {
          if (!profile) return profile;
          const effectId = getOverride(userId)?.profileEffectId?.trim();
          if (!effectId) return profile;

          const cached = profileCloneCache.get(userId);
          if (cached && cached.raw === profile && cached.sig === effectId) {
            return cached.clone;
          }

          const clone = Object.assign(
            Object.create(Object.getPrototypeOf(profile)),
            profile,
            {
              profileEffectId: effectId,
              profileEffect: { id: effectId },
            }
          );

          profileCloneCache.set(userId, { raw: profile, sig: effectId, clone });
          return clone;
        })
      );
    }
  },

  onUnload() {
    for (const unpatch of patches) unpatch();
    patches.length = 0;
    clearOverrideCache();
  },

  settings: Settings,
};
