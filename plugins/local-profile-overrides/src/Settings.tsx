import { findByProps, findByStoreName } from "@vendetta/metro";
import { React, ReactNative } from "@vendetta/metro/common";
import { storage } from "@vendetta/plugin";
import { useProxy } from "@vendetta/storage";
import { Forms } from "@vendetta/ui/components";
import { showToast } from "@vendetta/ui/toasts";
import {
  clearOverrideCache,
  copyCosmeticsFromUser,
  normalizeHexColor,
  resolveShopSku,
  type AvatarDecorationOverride,
  type MessageTagMode,
  type NameplateOverride,
  type ProfileFrameOverride,
  type UserOverride,
} from "./index";

const { ScrollView, View, Text, TouchableOpacity, Image, StyleSheet } = ReactNative;
const { FormSection, FormInput, FormRow, FormSwitchRow, FormDivider } = Forms;

const MEDIA_URI_REGEX = /^(https?:\/\/.+|data:image\/[a-z0-9.+-]+;base64,.+|file:\/\/.+)/i;
const OFFICIAL_ASSET_REGEX = /^(a_)?[a-f0-9]{16,64}$/i;

type TabKey = "name" | "avatar" | "banner" | "profile";

const TABS: Array<{ key: TabKey; label: string }> = [
  { key: "name", label: "Display Name" },
  { key: "avatar", label: "Avatar" },
  { key: "banner", label: "Banner" },
  { key: "profile", label: "Profile" },
];

const TAG_OPTIONS: Array<{ key: MessageTagMode; label: string }> = [
  { key: "default", label: "Default" },
  { key: "bot", label: "APP" },
  { key: "system", label: "SYSTEM" },
  { key: "none", label: "Hide" },
];

const styles = StyleSheet.create({
  tabBar: {
    flexDirection: "row",
    borderBottomWidth: 1,
    borderBottomColor: "rgba(255,255,255,0.12)",
    marginBottom: 8,
    paddingHorizontal: 8,
  },
  tabBtn: {
    flex: 1,
    paddingVertical: 10,
    alignItems: "center",
    borderBottomWidth: 2,
    borderBottomColor: "transparent",
  },
  tabBtnActive: {
    borderBottomColor: "#5865F2",
  },
  tabText: {
    color: "#B5BAC1",
    fontSize: 13,
    fontWeight: "600",
  },
  tabTextActive: {
    color: "#FFFFFF",
  },
  colorRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 16,
    paddingVertical: 8,
    gap: 12,
  },
  colorSwatch: {
    width: 36,
    height: 36,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.25)",
  },
  previewRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 16,
    paddingVertical: 10,
    gap: 12,
  },
  avatarPreview: {
    width: 60,
    height: 60,
    borderRadius: 30,
    backgroundColor: "rgba(255,255,255,0.08)",
  },
  bannerPreview: {
    width: "100%",
    height: 90,
    borderRadius: 8,
    backgroundColor: "rgba(255,255,255,0.08)",
  },
  smallBtn: {
    backgroundColor: "rgba(255,255,255,0.12)",
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 6,
  },
  smallBtnPrimary: {
    backgroundColor: "#5865F2",
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 6,
  },
  smallBtnText: {
    color: "#FFFFFF",
    fontSize: 13,
    fontWeight: "600",
  },
  chipRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    paddingHorizontal: 16,
    paddingVertical: 8,
    gap: 8,
  },
  chip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 6,
    backgroundColor: "rgba(255,255,255,0.1)",
  },
  chipActive: {
    backgroundColor: "#5865F2",
  },
  footerRow: {
    flexDirection: "row",
    gap: 10,
    paddingHorizontal: 16,
    paddingVertical: 14,
  },
  resetBtn: {
    flex: 1,
    backgroundColor: "#DA373C",
    paddingVertical: 12,
    borderRadius: 8,
    alignItems: "center",
  },
  saveBtn: {
    flex: 1,
    backgroundColor: "#5865F2",
    paddingVertical: 12,
    borderRadius: 8,
    alignItems: "center",
  },
  footerBtnText: {
    color: "#FFFFFF",
    fontSize: 14,
    fontWeight: "700",
  },
});

interface EditorProps {
  initialUserId?: string;
  lockUserId?: boolean;
  onDone?: () => void;
}

function UserEditorPanel({ initialUserId = "", lockUserId = false, onDone }: EditorProps) {
  const existing = (initialUserId ? storage.overrides?.[initialUserId] : undefined) as
    | UserOverride
    | undefined;

  const [tab, setTab] = React.useState<TabKey>("name");
  const [userId, setUserId] = React.useState(initialUserId);

  // Display Name tab state
  const [displayName, setDisplayName] = React.useState(existing?.displayName ?? "");
  const [usernameColor, setUsernameColor] = React.useState(existing?.usernameColor ?? "");
  const [overrideRoleColors, setOverrideRoleColors] = React.useState(
    existing?.overrideRoleColors ?? false
  );
  const [hideServerNicknames, setHideServerNicknames] = React.useState(
    existing?.hideServerNicknames ?? false
  );
  const [preferServerNicknames, setPreferServerNicknames] = React.useState(
    existing?.preferServerNicknames ?? false
  );

  // Avatar tab state
  const [avatarUrl, setAvatarUrl] = React.useState(existing?.avatarUrl ?? "");
  const [useDefaultAvatar, setUseDefaultAvatar] = React.useState(
    existing?.useDefaultAvatar ?? false
  );
  const [hideServerAvatars, setHideServerAvatars] = React.useState(
    existing?.hideServerAvatars ?? false
  );
  const [preferServerAvatar, setPreferServerAvatar] = React.useState(
    existing?.preferServerAvatar ?? false
  );

  // Banner & Nitro Theme tab state
  const [bannerUrl, setBannerUrl] = React.useState(existing?.bannerUrl ?? "");
  const [bannerColor, setBannerColor] = React.useState(existing?.bannerColor ?? "");
  const [overrideNitroTheme, setOverrideNitroTheme] = React.useState(
    existing?.overrideNitroTheme ?? false
  );
  const [themePrimaryColor, setThemePrimaryColor] = React.useState(
    existing?.themePrimaryColor ?? ""
  );
  const [themeAccentColor, setThemeAccentColor] = React.useState(
    existing?.themeAccentColor ?? ""
  );
  const [hideServerBanners, setHideServerBanners] = React.useState(
    existing?.hideServerBanners ?? false
  );
  const [preferServerBanner, setPreferServerBanner] = React.useState(
    existing?.preferServerBanner ?? false
  );

  // Profile & DM tab state
  const [buryDm, setBuryDm] = React.useState(existing?.buryDm ?? false);
  const [pronouns, setPronouns] = React.useState(existing?.pronouns ?? "");
  const [decorationUrl, setDecorationUrl] = React.useState(existing?.decorationUrl ?? "");
  const [avatarDecoration, setAvatarDecoration] = React.useState<
    AvatarDecorationOverride | undefined
  >(existing?.avatarDecoration);
  const [profileEffectId, setProfileEffectId] = React.useState(existing?.profileEffectId ?? "");
  const [profileEffectName, setProfileEffectName] = React.useState(
    existing?.profileEffectName ?? ""
  );
  const [nameplate, setNameplate] = React.useState<NameplateOverride | undefined>(
    existing?.nameplate
  );
  const [profileFrame, setProfileFrame] = React.useState<ProfileFrameOverride | undefined>(
    existing?.profileFrame
  );
  const [messageTag, setMessageTag] = React.useState<MessageTagMode>(
    existing?.messageTag ?? "default"
  );

  // Shop / Copy inputs
  const [shopInput, setShopInput] = React.useState("");
  const [shopLoading, setShopLoading] = React.useState(false);
  const [copySourceId, setCopySourceId] = React.useState("");

  React.useEffect(() => {
    const entry = (initialUserId ? storage.overrides?.[initialUserId] : undefined) as
      | UserOverride
      | undefined;
    setUserId(initialUserId);
    setDisplayName(entry?.displayName ?? "");
    setUsernameColor(entry?.usernameColor ?? "");
    setOverrideRoleColors(entry?.overrideRoleColors ?? false);
    setHideServerNicknames(entry?.hideServerNicknames ?? false);
    setPreferServerNicknames(entry?.preferServerNicknames ?? false);
    setAvatarUrl(entry?.avatarUrl ?? "");
    setUseDefaultAvatar(entry?.useDefaultAvatar ?? false);
    setHideServerAvatars(entry?.hideServerAvatars ?? false);
    setPreferServerAvatar(entry?.preferServerAvatar ?? false);
    setBannerUrl(entry?.bannerUrl ?? "");
    setBannerColor(entry?.bannerColor ?? "");
    setOverrideNitroTheme(entry?.overrideNitroTheme ?? false);
    setThemePrimaryColor(entry?.themePrimaryColor ?? "");
    setThemeAccentColor(entry?.themeAccentColor ?? "");
    setHideServerBanners(entry?.hideServerBanners ?? false);
    setPreferServerBanner(entry?.preferServerBanner ?? false);
    setBuryDm(entry?.buryDm ?? false);
    setPronouns(entry?.pronouns ?? "");
    setDecorationUrl(entry?.decorationUrl ?? "");
    setAvatarDecoration(entry?.avatarDecoration);
    setProfileEffectId(entry?.profileEffectId ?? "");
    setProfileEffectName(entry?.profileEffectName ?? "");
    setNameplate(entry?.nameplate);
    setProfileFrame(entry?.profileFrame);
    setMessageTag(entry?.messageTag ?? "default");
  }, [initialUserId]);

  const handleApplyShopItem = async () => {
    if (!shopInput.trim() || shopLoading) return;
    setShopLoading(true);
    try {
      const result = await resolveShopSku(shopInput);
      if (!result.ok) {
        showToast(result.error ?? "Could not load shop item");
        return;
      }

      if (result.patch.avatarDecoration) {
        setAvatarDecoration(result.patch.avatarDecoration);
        setDecorationUrl("");
      }
      if (result.patch.profileEffectId) {
        setProfileEffectId(result.patch.profileEffectId);
        setProfileEffectName(result.patch.profileEffectName ?? result.patch.profileEffectId);
      }
      if (result.patch.nameplate) {
        setNameplate(result.patch.nameplate);
      }
      if (result.patch.profileFrame) {
        setProfileFrame(result.patch.profileFrame);
      }

      setShopInput("");
      showToast(`Applied ${result.appliedLabels.join(", ")} (tap Save)`);
    } finally {
      setShopLoading(false);
    }
  };

  const handleCopyFromUser = () => {
    const patch = copyCosmeticsFromUser(copySourceId);
    if (!patch) {
      showToast("No cosmetics found on that User ID (view their profile once first)");
      return;
    }

    if (patch.avatarDecoration) {
      setAvatarDecoration(patch.avatarDecoration);
      setDecorationUrl("");
    }
    if (patch.profileEffectId) {
      setProfileEffectId(patch.profileEffectId);
      setProfileEffectName(patch.profileEffectName ?? patch.profileEffectId);
    }
    if (patch.nameplate) setNameplate(patch.nameplate);
    if (patch.profileFrame) setProfileFrame(patch.profileFrame);

    setCopySourceId("");
    showToast("Copied cosmetics (tap Save)");
  };

  const handleSave = () => {
    const cleanId = userId.trim();
    if (!/^\d{17,20}$/.test(cleanId)) {
      showToast("Enter a valid 17–20 digit Discord User ID");
      return;
    }

    const cleanAvatar = avatarUrl.trim();
    const cleanBanner = bannerUrl.trim();
    const cleanDecorUrl = decorationUrl.trim();
    const cleanUserColor = usernameColor.trim();
    const cleanBannerColor = bannerColor.trim();
    const cleanThemePrimary = themePrimaryColor.trim();
    const cleanThemeAccent = themeAccentColor.trim();

    if (cleanAvatar && !MEDIA_URI_REGEX.test(cleanAvatar)) {
      showToast("Avatar must be an http(s) URL, data:image base64, or file:// URI");
      return;
    }
    if (cleanBanner && !MEDIA_URI_REGEX.test(cleanBanner)) {
      showToast("Banner must be an http(s) URL, data:image base64, or file:// URI");
      return;
    }
    if (
      cleanDecorUrl &&
      !MEDIA_URI_REGEX.test(cleanDecorUrl) &&
      !OFFICIAL_ASSET_REGEX.test(cleanDecorUrl)
    ) {
      showToast("Custom decoration must be an image URL, data URI, or asset hash");
      return;
    }
    if (cleanUserColor && !normalizeHexColor(cleanUserColor)) {
      showToast("Username colour must be a hex code like #FF4FD8");
      return;
    }
    if (cleanBannerColor && !normalizeHexColor(cleanBannerColor)) {
      showToast("Banner colour must be a hex code like #5865F2");
      return;
    }
    if (cleanThemePrimary && !normalizeHexColor(cleanThemePrimary)) {
      showToast("Nitro Theme Primary must be a hex code like #1E1F22");
      return;
    }
    if (cleanThemeAccent && !normalizeHexColor(cleanThemeAccent)) {
      showToast("Nitro Theme Accent must be a hex code like #5865F2");
      return;
    }

    const nextOverride: UserOverride = {
      displayName: displayName.trim() || undefined,
      usernameColor: normalizeHexColor(cleanUserColor),
      overrideRoleColors,
      hideServerNicknames,
      preferServerNicknames,
      avatarUrl: cleanAvatar || undefined,
      useDefaultAvatar,
      hideServerAvatars,
      preferServerAvatar,
      bannerUrl: cleanBanner || undefined,
      bannerColor: normalizeHexColor(cleanBannerColor),
      overrideNitroTheme,
      themePrimaryColor: normalizeHexColor(cleanThemePrimary),
      themeAccentColor: normalizeHexColor(cleanThemeAccent),
      hideServerBanners,
      preferServerBanner,
      buryDm,
      pronouns: pronouns.trim() || undefined,
      decorationUrl: cleanDecorUrl || undefined,
      avatarDecoration,
      profileEffectId: profileEffectId.trim() || undefined,
      profileEffectName: profileEffectName.trim() || undefined,
      nameplate,
      profileFrame,
      messageTag,
    };

    storage.overrides ??= {};
    storage.overrides[cleanId] = nextOverride;
    clearOverrideCache();
    showToast(`Saved overrides for ${cleanId}`);
    onDone?.();
  };

  const handleResetAll = () => {
    const cleanId = userId.trim();
    if (cleanId && storage.overrides?.[cleanId]) {
      delete storage.overrides[cleanId];
      clearOverrideCache();
    }
    setDisplayName("");
    setUsernameColor("");
    setOverrideRoleColors(false);
    setHideServerNicknames(false);
    setPreferServerNicknames(false);
    setAvatarUrl("");
    setUseDefaultAvatar(false);
    setHideServerAvatars(false);
    setPreferServerAvatar(false);
    setBannerUrl("");
    setBannerColor("");
    setOverrideNitroTheme(false);
    setThemePrimaryColor("");
    setThemeAccentColor("");
    setHideServerBanners(false);
    setPreferServerBanner(false);
    setBuryDm(false);
    setPronouns("");
    setDecorationUrl("");
    setAvatarDecoration(undefined);
    setProfileEffectId("");
    setProfileEffectName("");
    setNameplate(undefined);
    setProfileFrame(undefined);
    setMessageTag("default");
    showToast("Reset all overrides for this user");
    onDone?.();
  };

  const resolvedUserColor = normalizeHexColor(usernameColor);
  const resolvedBannerColor = normalizeHexColor(bannerColor);
  const resolvedThemePrimary = normalizeHexColor(themePrimaryColor);
  const resolvedThemeAccent = normalizeHexColor(themeAccentColor);

  return (
    <View>
      {!lockUserId ? (
        <FormSection title="Target User">
          <FormInput
            title="User ID"
            placeholder="17–20 digit Discord User ID"
            value={userId}
            onChange={setUserId}
            keyboardType="numeric"
          />
        </FormSection>
      ) : null}

      <View style={styles.tabBar}>
        {TABS.map((t) => {
          const active = tab === t.key;
          return (
            <TouchableOpacity
              key={t.key}
              style={[styles.tabBtn, active && styles.tabBtnActive]}
              onPress={() => setTab(t.key)}
            >
              <Text style={[styles.tabText, active && styles.tabTextActive]}>
                {t.label}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>

      {tab === "name" ? (
        <FormSection title="Display Name & Colour">
          <FormInput
            title="Display Name"
            placeholder="Leave blank to keep original"
            value={displayName}
            onChange={setDisplayName}
          />
          <FormDivider />
          <FormInput
            title="Username Colour (Hex)"
            placeholder="e.g. #FF4FD8 (blank = default)"
            value={usernameColor}
            onChange={setUsernameColor}
          />
          <View style={styles.colorRow}>
            <View
              style={[
                styles.colorSwatch,
                { backgroundColor: resolvedUserColor ?? "#000000" },
              ]}
            />
            <Text style={{ color: "#B5BAC1", flex: 1 }}>
              {resolvedUserColor ?? "Default"}
            </Text>
            <TouchableOpacity
              style={styles.smallBtn}
              onPress={() => setUsernameColor("")}
            >
              <Text style={styles.smallBtnText}>Reset Colour</Text>
            </TouchableOpacity>
          </View>
          <FormDivider />
          <FormSwitchRow
            label="Override server role & Nitro name colours"
            subLabel="Force your custom username colour over roles and Nitro styles"
            value={overrideRoleColors}
            onValueChange={setOverrideRoleColors}
          />
          <FormDivider />
          <FormSwitchRow
            label="Hide server nicknames"
            value={hideServerNicknames}
            onValueChange={(v) => {
              setHideServerNicknames(v);
              if (v) setPreferServerNicknames(false);
            }}
          />
          <FormDivider />
          <FormSwitchRow
            label="Prefer server nicknames over the override"
            value={preferServerNicknames}
            onValueChange={(v) => {
              setPreferServerNicknames(v);
              if (v) setHideServerNicknames(false);
            }}
          />
        </FormSection>
      ) : null}

      {tab === "avatar" ? (
        <FormSection title="Avatar Image">
          <View style={styles.previewRow}>
            {avatarUrl.trim() && MEDIA_URI_REGEX.test(avatarUrl.trim()) ? (
              <Image
                source={{ uri: avatarUrl.trim() }}
                style={styles.avatarPreview}
              />
            ) : (
              <View style={styles.avatarPreview} />
            )}
            <TouchableOpacity
              style={styles.smallBtn}
              onPress={() => setAvatarUrl("")}
            >
              <Text style={styles.smallBtnText}>Reset Image</Text>
            </TouchableOpacity>
          </View>
          <FormInput
            title="Avatar URL or data:image base64"
            placeholder="https://i.postimg.cc/... or data:image/webp;base64,..."
            value={avatarUrl}
            onChange={setAvatarUrl}
          />
          <FormDivider />
          <FormSwitchRow
            label="Use Discord's default avatar"
            subLabel="Show the default Discord avatar in every server and DM"
            value={useDefaultAvatar}
            onValueChange={setUseDefaultAvatar}
          />
          <FormDivider />
          <FormSwitchRow
            label="Hide server avatars"
            value={hideServerAvatars}
            onValueChange={(v) => {
              setHideServerAvatars(v);
              if (v) setPreferServerAvatar(false);
            }}
          />
          <FormDivider />
          <FormSwitchRow
            label="Prefer server avatars over the override"
            value={preferServerAvatar}
            onValueChange={(v) => {
              setPreferServerAvatar(v);
              if (v) setHideServerAvatars(false);
            }}
          />
        </FormSection>
      ) : null}

      {tab === "banner" ? (
        <>
          <FormSection title="Banner Image & Colour">
            {bannerUrl.trim() && MEDIA_URI_REGEX.test(bannerUrl.trim()) ? (
              <View style={{ paddingHorizontal: 16, paddingTop: 8 }}>
                <Image
                  source={{ uri: bannerUrl.trim() }}
                  style={styles.bannerPreview}
                  resizeMode="cover"
                />
              </View>
            ) : null}
            <FormInput
              title="Banner URL or data:image base64"
              placeholder="https://i.postimg.cc/banner.png"
              value={bannerUrl}
              onChange={setBannerUrl}
            />
            <View style={styles.colorRow}>
              <TouchableOpacity
                style={styles.smallBtn}
                onPress={() => setBannerUrl("")}
              >
                <Text style={styles.smallBtnText}>Reset Banner Image</Text>
              </TouchableOpacity>
            </View>
            <FormDivider />
            <FormInput
              title="Banner Colour (Hex)"
              placeholder="e.g. #5865F2 (blank = default)"
              value={bannerColor}
              onChange={setBannerColor}
            />
            <View style={styles.colorRow}>
              <View
                style={[
                  styles.colorSwatch,
                  { backgroundColor: resolvedBannerColor ?? "#000000" },
                ]}
              />
              <Text style={{ color: "#B5BAC1", flex: 1 }}>
                {resolvedBannerColor ?? "Default"}
              </Text>
              <TouchableOpacity
                style={styles.smallBtn}
                onPress={() => setBannerColor("")}
              >
                <Text style={styles.smallBtnText}>Reset Colour</Text>
              </TouchableOpacity>
            </View>
            <FormDivider />
            <FormSwitchRow
              label="Hide server banners"
              value={hideServerBanners}
              onValueChange={(v) => {
                setHideServerBanners(v);
                if (v) setPreferServerBanner(false);
              }}
            />
            <FormDivider />
            <FormSwitchRow
              label="Prefer server banners over the override"
              value={preferServerBanner}
              onValueChange={(v) => {
                setPreferServerBanner(v);
                if (v) setHideServerBanners(false);
              }}
            />
          </FormSection>

          <FormSection title="Nitro Profile Theme Override">
            <FormSwitchRow
              label="Override Nitro profile theme"
              subLabel="Strip their Nitro gradient (leave colours blank) or replace it below"
              value={overrideNitroTheme}
              onValueChange={setOverrideNitroTheme}
            />
            <FormDivider />
            <FormInput
              title="Nitro Theme Primary (Hex)"
              placeholder="e.g. #1A1B26 (replaces top/primary Nitro colour)"
              value={themePrimaryColor}
              onChange={setThemePrimaryColor}
            />
            <View style={styles.colorRow}>
              <View
                style={[
                  styles.colorSwatch,
                  { backgroundColor: resolvedThemePrimary ?? "#000000" },
                ]}
              />
              <Text style={{ color: "#B5BAC1", flex: 1 }}>
                {resolvedThemePrimary ?? "Not set"}
              </Text>
              <TouchableOpacity
                style={styles.smallBtn}
                onPress={() => setThemePrimaryColor("")}
              >
                <Text style={styles.smallBtnText}>Reset</Text>
              </TouchableOpacity>
            </View>
            <FormDivider />
            <FormInput
              title="Nitro Theme Accent (Hex)"
              placeholder="e.g. #7AA2F7 (replaces bottom/accent Nitro colour)"
              value={themeAccentColor}
              onChange={setThemeAccentColor}
            />
            <View style={styles.colorRow}>
              <View
                style={[
                  styles.colorSwatch,
                  { backgroundColor: resolvedThemeAccent ?? "#000000" },
                ]}
              />
              <Text style={{ color: "#B5BAC1", flex: 1 }}>
                {resolvedThemeAccent ?? "Not set"}
              </Text>
              <TouchableOpacity
                style={styles.smallBtn}
                onPress={() => setThemeAccentColor("")}
              >
                <Text style={styles.smallBtnText}>Reset</Text>
              </TouchableOpacity>
            </View>
          </FormSection>
        </>
      ) : null}

      {tab === "profile" ? (
        <>
          <FormSection title="DM List">
            <FormSwitchRow
              label="Bury chat at bottom of DMs"
              subLabel="Always keep this user's DM pushed to the bottom of your DM list"
              value={buryDm}
              onValueChange={setBuryDm}
            />
          </FormSection>

          <FormSection title="Pronouns">
            <FormInput
              title="Pronouns"
              placeholder="Enter pronouns"
              value={pronouns}
              onChange={setPronouns}
            />
          </FormSection>

          <FormSection title="Add From the Shop">
            <FormInput
              title="Shop link or SKU ID"
              placeholder="https://discord.com/shop#itemSkuId=1447609132763975690"
              value={shopInput}
              onChange={setShopInput}
            />
            <View style={styles.colorRow}>
              <TouchableOpacity
                style={styles.smallBtnPrimary}
                onPress={handleApplyShopItem}
              >
                <Text style={styles.smallBtnText}>
                  {shopLoading ? "Loading..." : "Apply Item"}
                </Text>
              </TouchableOpacity>
            </View>
          </FormSection>

          <FormSection title="Cosmetic Overrides (Tap to Clear)">
            <FormRow
              label="Avatar Decoration"
              subLabel={
                avatarDecoration?.name ??
                avatarDecoration?.asset ??
                (decorationUrl.trim() ? decorationUrl.trim() : "Discord default")
              }
              onPress={() => {
                setAvatarDecoration(undefined);
                setDecorationUrl("");
                showToast("Cleared Avatar Decoration");
              }}
            />
            <FormDivider />
            <FormInput
              title="Or Custom Decoration URL / Asset Hash"
              placeholder="https://.../frame.png or a_62ebcb27..."
              value={decorationUrl}
              onChange={(val) => {
                setDecorationUrl(val);
                if (val.trim()) setAvatarDecoration(undefined);
              }}
            />
            <FormDivider />
            <FormRow
              label="Profile Effect"
              subLabel={profileEffectName || profileEffectId || "Discord default"}
              onPress={() => {
                setProfileEffectId("");
                setProfileEffectName("");
                showToast("Cleared Profile Effect");
              }}
            />
            <FormDivider />
            <FormRow
              label="Nameplate"
              subLabel={nameplate?.label ?? nameplate?.asset ?? "Discord default"}
              onPress={() => {
                setNameplate(undefined);
                showToast("Cleared Nameplate");
              }}
            />
            <FormDivider />
            <FormRow
              label="Profile Frame"
              subLabel={profileFrame?.name ?? profileFrame?.id ?? "Discord default"}
              onPress={() => {
                setProfileFrame(undefined);
                showToast("Cleared Profile Frame");
              }}
            />
          </FormSection>

          <FormSection title="Copy From a User">
            <FormInput
              title="Source User ID"
              placeholder="Paste another user's ID to copy their cosmetics"
              value={copySourceId}
              onChange={setCopySourceId}
              keyboardType="numeric"
            />
            <View style={styles.colorRow}>
              <TouchableOpacity
                style={styles.smallBtn}
                onPress={handleCopyFromUser}
              >
                <Text style={styles.smallBtnText}>Copy Cosmetics</Text>
              </TouchableOpacity>
            </View>
          </FormSection>

          <FormSection title="Message Tag">
            <View style={styles.chipRow}>
              {TAG_OPTIONS.map((opt) => {
                const active = messageTag === opt.key;
                return (
                  <TouchableOpacity
                    key={opt.key}
                    style={[styles.chip, active && styles.chipActive]}
                    onPress={() => setMessageTag(opt.key)}
                  >
                    <Text style={styles.smallBtnText}>{opt.label}</Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          </FormSection>
        </>
      ) : null}

      <View style={styles.footerRow}>
        <TouchableOpacity style={styles.resetBtn} onPress={handleResetAll}>
          <Text style={styles.footerBtnText}>Reset All</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.saveBtn} onPress={handleSave}>
          <Text style={styles.footerBtnText}>Save</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

export function QuickEditSheet({ userId }: { userId: string }) {
  useProxy(storage);
  storage.overrides ??= {};

  const UserStore = findByStoreName("UserStore");
  const targetUser = UserStore?.getUser?.(userId);
  const userLabel = targetUser?.username ? targetUser.username : userId;

  const LazyActionSheet = findByProps("openLazy", "hideActionSheet");
  const ActionSheet = findByProps("ActionSheet")?.ActionSheet;
  const Wrapper = ActionSheet ?? View;

  return (
    <Wrapper>
      <ScrollView
        style={{ maxHeight: 580 }}
        keyboardShouldPersistTaps="handled"
      >
        <FormSection title={`Edit User ${userLabel}`}>
          <UserEditorPanel
            initialUserId={userId}
            lockUserId
            onDone={() => LazyActionSheet?.hideActionSheet?.()}
          />
        </FormSection>
      </ScrollView>
    </Wrapper>
  );
}

export default function Settings() {
  useProxy(storage);
  storage.overrides ??= {};

  const [selectedId, setSelectedId] = React.useState("");
  const entries = Object.entries(storage.overrides as Record<string, UserOverride>);

  const summarize = (entry: UserOverride) => {
    const parts: string[] = [];
    if (entry.buryDm) parts.push("Buried DM");
    if (entry.displayName) parts.push("Name");
    if (entry.usernameColor) parts.push("Colour");
    if (entry.avatarUrl || entry.useDefaultAvatar) parts.push("Avatar");
    if (entry.bannerUrl || entry.bannerColor) parts.push("Banner");
    if (entry.overrideNitroTheme || entry.themePrimaryColor || entry.themeAccentColor) {
      parts.push("Nitro Theme");
    }
    if (entry.avatarDecoration || entry.decorationUrl) parts.push("Decor");
    if (entry.profileEffectId) parts.push("Effect");
    if (entry.nameplate) parts.push("Nameplate");
    if (entry.profileFrame) parts.push("Frame");
    if (entry.pronouns) parts.push("Pronouns");
    return parts.join(" · ") || "Custom";
  };

  return (
    <ScrollView style={{ flex: 1 }} keyboardShouldPersistTaps="handled">
      <UserEditorPanel
        initialUserId={selectedId}
        onDone={() => setSelectedId("")}
      />

      <FormSection title={`Saved Overrides (${entries.length})`}>
        {entries.length === 0 ? (
          <FormRow label="No overrides saved yet" />
        ) : (
          entries.map(([id, entry]) => (
            <React.Fragment key={id}>
              <FormRow
                label={entry.displayName ? `${entry.displayName} (${id})` : id}
                subLabel={`Active: ${summarize(entry)}`}
                onPress={() => {
                  setSelectedId(id);
                  showToast(`Loaded ${id} into editor`);
                }}
              />
              <FormDivider />
            </React.Fragment>
          ))
        )}
      </FormSection>
    </ScrollView>
  );
}
