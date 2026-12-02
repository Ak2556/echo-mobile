import React, { useState } from 'react';
import { ICON_SIZE } from '../lib/ui/icons';
import { V2FeatureGuard } from '../components/common/V2FeatureGuard';
import { useVoiceScreenActions } from '../lib/voice/useVoiceScreenActions';
import { View, Text, TextInput, ScrollView, } from 'react-native';
import { KeyboardAvoidingView } from '../components/ui/KeyboardAvoidingView';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import Animated, { FadeInDown, FadeIn } from 'react-native-reanimated';
import { PaperPlaneTilt, Lightning, Broadcast, Clock } from 'phosphor-react-native';
import { Button } from '../components/ui/Button';
import { Avatar } from '../components/ui/Avatar';
import { warmAvatarColor } from '../lib/social/avatarPalette';
import { showToast } from '../components/ui/Toast';
import { useAppStore } from '../store/useAppStore';
import { useTheme } from '../lib/ui/theme';
import { Story } from '../types';
import { playSoundEffect } from '../lib/ui/sound';
import { isSupabaseRemote } from '../lib/core/remoteConfig';
import { ttx } from '../lib/i18n/i18n';
import { BackButton } from '../components/ui/BackButton';

const STORY_DURATION_HOURS = 24;

// Stories are flagged off (featureFlags.stories). Without the guard, a saved
// link or a voice route still rendered these screens: create-story showed its
// composer, and story with no stories to show backed out to wherever the user
// came from (often Messages).
export default function CreateStoryScreen() {
  return <V2FeatureGuard flag="stories"><CreateStoryScreenInner /></V2FeatureGuard>;
}

function CreateStoryScreenInner() {
  const router = useRouter();
  const { colors, radius, fontSizes, animation } = useTheme();
  const { username, userId, avatarColor, avatarUrl, displayName, addStory } = useAppStore();

  // Hooks must always be called unconditionally
  const [prompt, setPrompt] = useState('');
  const [response, setResponse] = useState('');

  // Voice dictation appends to the response, so a story can be spoken in
  // pieces. It fills the field and never submits: the user reads back what
  // was heard before it goes anywhere.
  useVoiceScreenActions({
    composeText: (spoken) => {
      setResponse((prev) => (prev ? `${prev} ${spoken}` : spoken));
      return true;
    },
  });
  const [publishing, setPublishing] = useState(false);

  if (isSupabaseRemote()) {
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: colors.bg }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: colors.border }}>
          <BackButton />
          <Text style={{ color: colors.text, fontWeight: '700', fontSize: fontSizes.title }}>{ttx("Create Story")}</Text>
        </View>
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 32 }}>
          <Broadcast color={colors.accent} size={48} />
          <Text style={{ color: colors.text, fontWeight: '700', fontSize: 18, marginTop: 16, textAlign: 'center' }}>{ttx("Stories are unavailable")}</Text>
          <Text style={{ color: colors.textMuted, fontSize: fontSizes.label, marginTop: 8, textAlign: 'center', lineHeight: 21 }}>
            {ttx("Share your thoughts as an Echo instead. Echoes stay available in your feed.")}
          </Text>
          <Button label={ttx("Share an Echo instead")} onPress={() => router.replace('/create-post')} style={{ marginTop: 24, alignSelf: 'center' }} />
          <Button label={ttx("Go back")} onPress={() => router.back()} variant="ghost" style={{ marginTop: 12, alignSelf: 'center' }} />
        </View>
      </SafeAreaView>
    );
  }

  const canPublish = prompt.trim().length > 0 && response.trim().length > 0 && !publishing;

  const handlePublish = () => {
    if (!canPublish) return;

    const now = new Date();
    const expiresAt = new Date(now.getTime() + STORY_DURATION_HOURS * 60 * 60 * 1000);

    const story: Story = {
      id: `story_${Date.now()}`,
      userId,
      username: username || 'anonymous',
      displayName: displayName || username || 'anonymous',
      avatarColor: warmAvatarColor(avatarColor, username ?? displayName ?? 'me'),
      prompt: prompt.trim(),
      response: response.trim(),
      viewCount: 0,
      isViewed: true,
      createdAt: now.toISOString(),
      expiresAt: expiresAt.toISOString(),
    };

    setPublishing(true);
    setTimeout(() => {
      addStory(story);
      playSoundEffect('success');
      showToast('Story shared for 24h', 'Broadcast');
      setPublishing(false);
      router.back();
    }, 300);
  };

  return (
    <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: colors.bg }}>
      <View style={[{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingVertical: 12 }, { borderBottomWidth: 1, borderBottomColor: colors.border }]}>
        <BackButton />
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Broadcast color={colors.accent} size={ICON_SIZE.sm} />
          <Text style={{ color: colors.text, fontWeight: '700', fontSize: fontSizes.title }}>{ttx("New Story")}</Text>
        </View>
        <Button label={ttx("Share")} onPress={handlePublish} size="compact" disabled={!canPublish} loading={publishing} leftIcon={PaperPlaneTilt} />
      </View>

      <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
        <ScrollView style={{ flex: 1, paddingHorizontal: 16, paddingTop: 16 }} showsVerticalScrollIndicator={false}>
          <Animated.View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 16 }} entering={animation(FadeIn.delay(50))}>
            <View style={[{ marginRight: 12 }, { borderRadius: 24, borderWidth: 2.5, borderColor: colors.accent }]}>
              <Avatar name={username || '?'} color={avatarColor} url={avatarUrl} size={43} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={{ color: colors.text, fontWeight: '700', fontSize: fontSizes.body }}>
                {displayName || username || 'You'}
              </Text>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 2 }}>
                <Clock color={colors.textMuted} size={10} />
                <Text style={{ color: colors.textMuted, fontSize: fontSizes.caption }}>{ttx("Expires in 24 hours")}</Text>
              </View>
            </View>
          </Animated.View>

          <Animated.View entering={animation(FadeInDown.delay(100).duration(220))}>
            <Text style={{ color: colors.textMuted, fontSize: fontSizes.caption, fontWeight: '600', marginBottom: 8, marginLeft: 4 }}>{ttx("Asked")}</Text>
            <View
              style={[{ padding: 16, marginBottom: 16 }, {
                backgroundColor: colors.surface,
                borderRadius: radius.card,
                borderWidth: 1,
                borderColor: colors.border,
              }]}
            >
              <TextInput
                multiline
                value={prompt}
                onChangeText={setPrompt}
                placeholder={ttx("What question sparked this story?")}
                placeholderTextColor={colors.textMuted}
                maxLength={200}
                style={{ color: colors.text, fontSize: fontSizes.body, minHeight: 50 }}
              />
              <Text style={{ color: colors.textMuted, fontSize: fontSizes.caption, textAlign: 'right', marginTop: 6 }}>
                {prompt.length}/200
              </Text>
            </View>
          </Animated.View>

          <Animated.View entering={animation(FadeInDown.delay(150).duration(220))}>
            <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 8, marginLeft: 4, gap: 6 }}>
              <Lightning color={colors.accent} size={ICON_SIZE.xs} />
              <Text style={{ color: colors.textMuted, fontSize: fontSizes.caption, fontWeight: '600' }}>{ttx("Echo")}</Text>
            </View>
            <View
              style={[{ padding: 16, marginBottom: 16 }, {
                backgroundColor: colors.accentMuted,
                borderRadius: radius.card,
                borderWidth: 1,
                borderColor: colors.accent,
              }]}
            >
              <TextInput
                multiline
                value={response}
                onChangeText={setResponse}
                placeholder={ttx("The wisdom to share...")}
                placeholderTextColor={colors.textMuted}
                maxLength={500}
                style={{ color: colors.text, fontSize: fontSizes.body, minHeight: 100 }}
              />
              <Text style={{ color: colors.textMuted, fontSize: fontSizes.caption, textAlign: 'right', marginTop: 6 }}>
                {response.length}/500
              </Text>
            </View>
          </Animated.View>

          <Animated.View entering={animation(FadeInDown.delay(200).duration(220))}>
            <View
              style={[{ padding: 12, flexDirection: 'row', alignItems: 'center', gap: 8 }, {
                backgroundColor: colors.surfaceHover,
                borderRadius: radius.md,
                borderLeftWidth: 3,
                borderLeftColor: colors.accent,
              }]}
            >
              <Broadcast color={colors.accent} size={ICON_SIZE.xs} />
              <Text style={{ color: colors.textSecondary, fontSize: fontSizes.caption, flex: 1 }}>
                {ttx("Stories appear in the home feed circles and disappear after 24 hours.")}
              </Text>
            </View>
          </Animated.View>

          <View style={{ height: 40 }} />
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
