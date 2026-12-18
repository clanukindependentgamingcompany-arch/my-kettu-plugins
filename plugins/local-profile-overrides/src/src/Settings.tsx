import { React, ReactNative } from "@vendetta/metro/common";
import { storage } from "@vendetta/plugin";
import { useProxy } from "@vendetta/storage";
import { Forms } from "@vendetta/ui/components";
import { showToast } from "@vendetta/ui/toasts";
import { clearOverrideCache, type UserOverride } from "./index";

const { ScrollView } = ReactNative;
const { FormSection, FormInput, FormRow, FormSwitchRow, FormDivider } = Forms;

const MEDIA_URI_REGEX = /^(https?:\/\/.+|data:image\/[a-z0-9.+-]+;base64,.+|file:\/\/.+)/i;
const OFFICIAL_ASSET_REGEX = /^(a_)?[a-f0-9]{16,64}$/i;

export default function Settings() {
  useProxy(storage);
  storage.overrides ??= {};

  const [userId, setUserId] = React.useState("");
  const [displayName, setDisplayName] = React.useState("");
  const [avatarUrl, setAvatarUrl] = React.useState("");
  const [decorationUrl, setDecorationUrl] = React.useState("");
  const [profileEffectId, setProfileEffectId] = React.useState("");
  const [overrideServerNick, setOverrideServerNick] = React.useState(true);

  const saveOverride = () => {
    const cleanId = userId.trim();
    const cleanName = displayName.trim();
    const cleanAvatar = avatarUrl.trim();
    const cleanDecor = decorationUrl.trim();
    const cleanEffect = profileEffectId.trim();

    if (!/^\d{17,20}$/.test(cleanId)) {
      showToast("Enter a valid 17–20 digit Discord User ID");
      return;
    }

    if (!cleanName && !cleanAvatar && !cleanDecor && !cleanEffect) {
      showToast("Fill in at least one override field");
      return;
    }

    if (cleanAvatar && !MEDIA_URI_REGEX.test(cleanAvatar)) {
      showToast("PFP must be an http(s) URL, data:image base64 URI, or file:// URI");
      return;
    }

    if (
      cleanDecor &&
      !MEDIA_URI_REGEX.test(cleanDecor) &&
      !OFFICIAL_ASSET_REGEX.test(cleanDecor)
    ) {
      showToast("Decoration must be an image URL/data URI or Discord asset hash");
      return;
    }

    if (cleanEffect && !/^\d{17,20}$/.test(cleanEffect)) {
      showToast("Profile Effect ID must be a 17–20 digit Discord ID");
      return;
    }

    storage.overrides[cleanId] = {
      displayName: cleanName || undefined,
      avatarUrl: cleanAvatar || undefined,
      decorationUrl: cleanDecor || undefined,
      profileEffectId: cleanEffect || undefined,
      overrideServerNick,
    };

    clearOverrideCache();
    setUserId("");
    setDisplayName("");
    setAvatarUrl("");
    setDecorationUrl("");
    setProfileEffectId("");
    setOverrideServerNick(true);
    showToast(`Saved override for ${cleanId}`);
  };

  const loadForEdit = (id: string, entry: UserOverride) => {
    setUserId(id);
    setDisplayName(entry.displayName ?? "");
    setAvatarUrl(entry.avatarUrl ?? "");
    setDecorationUrl(entry.decorationUrl ?? "");
    setProfileEffectId(entry.profileEffectId ?? "");
    setOverrideServerNick(entry.overrideServerNick ?? true);
    showToast(`Loaded ${id} into editor`);
  };

  const removeOverride = (id: string) => {
    delete storage.overrides[id];
    clearOverrideCache();
    showToast(`Removed override for ${id}`);
  };

  const entries = Object.entries(storage.overrides as Record<string, UserOverride>);

  const summarize = (entry: UserOverride) => {
    const parts: string[] = [];
    if (entry.avatarUrl) parts.push("PFP");
    if (entry.decorationUrl) parts.push("Decoration");
    if (entry.profileEffectId) parts.push("Effect");
    if (entry.displayName) parts.push("Name");
    return parts.join(" · ") || "Empty";
  };

  return (
    <ScrollView style={{ flex: 1 }}>
      <FormSection title="Add or Edit User Override">
        <FormInput
          title="User ID"
          placeholder="e.g. 123456789012345678"
          value={userId}
          onChange={setUserId}
          keyboardType="numeric"
        />
        <FormDivider />
        <FormInput
          title="Custom Display Name (optional)"
          placeholder="Leave blank to keep original"
          value={displayName}
          onChange={setDisplayName}
        />
        <FormDivider />
        <FormInput
          title="Client-Side PFP (URL or data:image base64)"
          placeholder="https://... or data:image/webp;base64,..."
          value={avatarUrl}
          onChange={setAvatarUrl}
        />
        <FormDivider />
        <FormInput
          title="Avatar Decoration (Image URL, data URI, or asset hash)"
          placeholder="https://.../frame.png or a_62ebcb27..."
          value={decorationUrl}
          onChange={setDecorationUrl}
        />
        <FormDivider />
        <FormInput
          title="Profile Effect ID (optional, official ID)"
          placeholder="17–20 digit Profile Effect snowflake"
          value={profileEffectId}
          onChange={setProfileEffectId}
          keyboardType="numeric"
        />
        <FormDivider />
        <FormSwitchRow
          label="Override Server Nicknames"
          subLabel="Force your custom name inside servers too"
          value={overrideServerNick}
          onValueChange={setOverrideServerNick}
        />
        <FormDivider />
        <FormRow
          label="Save Override"
          subLabel="Tap to add or update this User ID"
          onPress={saveOverride}
        />
      </FormSection>

      <FormSection title={`Saved Overrides (${entries.length})`}>
        {entries.length === 0 ? (
          <FormRow label="No overrides saved yet" />
        ) : (
          entries.map(([id, entry]) => (
            <React.Fragment key={id}>
              <FormRow
                label={entry.displayName ? `${entry.displayName} (${id})` : id}
                subLabel={`Active: ${summarize(entry)}`}
                onPress={() => loadForEdit(id, entry)}
              />
              <FormRow
                label={`Delete ${id}`}
                onPress={() => removeOverride(id)}
              />
              <FormDivider />
            </React.Fragment>
          ))
        )}
      </FormSection>
    </ScrollView>
  );
}
