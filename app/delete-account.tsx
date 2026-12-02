import React, { useState } from 'react';
import { ICON_SIZE } from '../lib/ui/icons';
import { View, Text, Pressable, Alert, ActivityIndicator, ScrollView } from 'react-native';
import { ResponsiveScreen } from '../components/ui/ResponsiveScreen';
import { useRouter } from 'expo-router';
import { Warning, Trash } from 'phosphor-react-native';
import { ScreenHeader } from '../components/ui/ScreenHeader';
import { TextInput } from '../components/ui/TextInput';
import { useTheme } from '../lib/ui/theme';
import { deleteAccount } from '../lib/supabaseEchoApi';
import { supabase } from '../lib/supabase';
import { forgetLocalDevice } from '../lib/e2ee/deviceKeys';
import { useAppStore } from '../store/useAppStore';
import { showToast } from '../components/ui/Toast';
import { track } from '../lib/core/analytics';
import { ttx } from '../lib/i18n/i18n';
import { ON_STATUS } from '../lib/ui/fixedColors';

/**
 * In-app account deletion — required by Apple App Store guideline 5.1.1(v).
 *
 * Two-step confirmation: the user types DELETE into a confirm field, then
 * taps a destructive button that calls the `delete_account()` SQL RPC. On
 * success we clear the session, reset local state, and route back to /auth/
 * login. On failure we show a toast — the local state is untouched, so the
 * user can retry.
 */
export default function DeleteAccountScreen() {
  const router = useRouter();
  const { colors, radius, fontSizes } = useTheme();
  const [confirmText, setConfirmText] = useState('');
  const [deleting, setDeleting] = useState(false);
  const { resetSocialData, clearChatHistory } = useAppStore();

  const canDelete = confirmText.trim().toUpperCase() === 'DELETE' && !deleting;

  const handleDelete = async () => {
    if (!canDelete) return;
    setDeleting(true);
    // Read before the account goes: afterwards there is no session to ask.
    const userId = useAppStore.getState().userId;
    try {
      await deleteAccount();
      track('account_deleted');
      // Sign-out keeps the E2EE key (so history survives a re-sign-in);
      // deletion is the one path that removes it.
      if (userId) await forgetLocalDevice(userId).catch(() => undefined);
      // Best-effort: revoke session locally even though the auth.users row is
      // gone server-side. signOut() drops the AsyncStorage session entry.
      await supabase.auth.signOut().catch(() => undefined);
      resetSocialData();
      clearChatHistory();
      showToast('Account deleted', 'Done');
      router.replace('/auth/login');
    } catch (e) {
      Alert.alert('Could not delete account', (e as Error).message);
      setDeleting(false);
    }
  };

  return (
    <ResponsiveScreen width="form" edges={['top', 'bottom']}>
      <ScreenHeader title={ttx("Delete account")} />

      <ScrollView contentContainerStyle={{ padding: 24, gap: 16 }} automaticallyAdjustKeyboardInsets keyboardShouldPersistTaps="handled">
        {/* Warning hero */}
        <View
          style={{
            backgroundColor: colors.danger + '12',
            borderRadius: radius.card,
            borderWidth: 1,
            borderColor: colors.danger + '30',
            padding: 16,
            flexDirection: 'row',
            gap: 12,
            alignItems: 'flex-start',
          }}
        >
          <Warning color={colors.danger} size={22} weight="duotone" style={{ marginTop: 1 }} />
          <View style={{ flex: 1 }}>
            <Text style={{ color: colors.text, fontWeight: '700', fontSize: 15, marginBottom: 4 }}>
              {ttx("This is permanent")}
            </Text>
            <Text style={{ color: colors.textSecondary, fontSize: fontSizes.small, lineHeight: 19 }}>
              {ttx("We'll delete your profile, echoes, comments, reactions, bookmarks, and chat history. None of it can be recovered.")}
            </Text>
          </View>
        </View>

        {/* What gets deleted */}
        <View style={{ gap: 6 }}>
          <Text style={{ color: colors.textMuted, fontSize: fontSizes.caption, fontWeight: '600' }}>
            {ttx("What we delete")}
          </Text>
          {[
            'Your profile and avatar',
            'Every echo and comment you posted',
            'Reactions, bookmarks, follows, mutes',
            'Direct messages you sent',
            'Your AI chat history',
            'Push token and email/phone reservation',
          ].map(item => (
            <Text key={item} style={{ color: colors.textSecondary, fontSize: fontSizes.small, lineHeight: 22 }}>
              · {item}
            </Text>
          ))}
        </View>

        {/* Confirmation field */}
        <View style={{ marginTop: 12, gap: 8 }}>
          <Text style={{ color: colors.text, fontSize: fontSizes.label, fontWeight: '600' }}>
            {ttx("Type")} <Text style={{ color: colors.danger, fontWeight: '800' }}>{ttx("DELETE")}</Text> {ttx("to confirm")}
          </Text>
          <TextInput
            value={confirmText}
            onChangeText={setConfirmText}
            placeholder={ttx("DELETE")}
            autoCapitalize="characters"
            autoCorrect={false}
          />
        </View>

        {/* Destructive CTA — visual treatment on the View so the flex row
            survives Release builds (Pressable.style function gets dropped). */}
        <View style={{
          marginTop: 12,
          backgroundColor: canDelete ? colors.danger : colors.surfaceHover,
          borderRadius: radius.lg,
          opacity: canDelete ? 1 : 0.5,
        }}>
          <Pressable
            onPress={handleDelete}
            disabled={!canDelete}
            style={{
              paddingVertical: 14,
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 8,
            }}
            accessibilityRole="button"
            accessibilityLabel={ttx("Delete my account")}
          >
            {deleting
              ? <ActivityIndicator color={ON_STATUS} />
              : <>
                <Trash color={ON_STATUS} size={ICON_SIZE.sm} weight="bold" />
                <Text style={{ color: ON_STATUS, fontWeight: '700', fontSize: 15 }}>{ttx("Delete my account")}</Text>
              </>}
          </Pressable>
        </View>

        <Pressable
          onPress={() => router.back()}
          style={{ marginTop: 4, alignItems: 'center', paddingVertical: 12 }}
        >
          <Text style={{ color: colors.textMuted, fontSize: fontSizes.label, fontWeight: '600' }}>{ttx("Cancel")}</Text>
        </Pressable>
      </ScrollView>
    </ResponsiveScreen>
  );
}
