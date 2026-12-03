import React, { useState, useEffect } from 'react';
import { ICON_SIZE } from '../lib/ui/icons';
import { useVoiceScreenActions } from '../lib/voice/useVoiceScreenActions';
import {
  View, Text, TextInput, ScrollView,
  Alert, TouchableOpacity, Pressable,
} from 'react-native';
import { KeyboardAvoidingView } from '../components/ui/KeyboardAvoidingView';
import { Image } from 'expo-image';
import { ResponsiveScreen } from '../components/ui/ResponsiveScreen';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import Animated, { FadeIn, FadeInDown } from 'react-native-reanimated';
import {
  Check, Lightning, Hash, Image as ImageIcon,
  VideoCamera, ChartBar, X, Plus, Clock, Link, MusicNotes, SpotifyLogo,
} from 'phosphor-react-native';
import { MusicPickerModal, type Song } from '../components/ui/MusicPicker';
import { musicColumnsForUpdate } from '../lib/feed/postMusic';
import { SPOTIFY_GREEN, songLine, spotifyTrackId } from '../lib/media/spotifyLink';
import { useSpotifyCover } from '../lib/media/spotifyCover';
import { Button } from '../components/ui/Button';
import { ScreenHeader } from '../components/ui/ScreenHeader';
import { Avatar } from '../components/ui/Avatar';
import { showToast } from '../components/ui/Toast';
import { useAppStore } from '../store/useAppStore';
import { friendlyWriteError } from '../lib/core/mutationErrors';
import { useTheme } from '../lib/ui/theme';
import { PollOption } from '../types';
import { isSupabaseRemote } from '../lib/core/remoteConfig';
import { updateRemoteEcho } from '../lib/supabaseEchoApi';
import { MAX_POST_PHOTOS } from '../lib/media/composerMedia';
import { orderedMediaUrls } from '../lib/media/postMedia';
import { withoutPlaceholderCaption } from '../lib/feed/placeholderCaption';
import { ttx } from '../lib/i18n/i18n';

type PostType = 'text' | 'photo' | 'video' | 'poll';

const POST_TYPES: { key: PostType; label: string; Icon: React.ComponentType<any> }[] = [
  { key: 'text', label: 'Text', Icon: Lightning },
  { key: 'photo', label: 'Photo', Icon: ImageIcon },
  { key: 'video', label: 'Video', Icon: VideoCamera },
  { key: 'poll', label: 'Poll', Icon: ChartBar },
];

const POLL_DURATIONS = [
  { label: '1h', hours: 1 },
  { label: '6h', hours: 6 },
  { label: '24h', hours: 24 },
  { label: '7d', hours: 168 },
];

export default function EditPostScreen() {
  const router = useRouter();
  const qc = useQueryClient();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { colors, radius, fontSizes, animation } = useTheme();
  const { publishedEchoes, updateEcho, username, avatarColor, avatarUrl, displayName } = useAppStore();

  const echo = publishedEchoes.find(e => e.id === id);

  const [postType, setPostType] = useState<PostType>((echo?.postType as PostType) ?? 'text');
  const [prompt, setPrompt] = useState(echo?.prompt ?? '');
  const [response, setResponse] = useState(echo?.response ?? '');

  // Voice dictation appends to the response, so an edit can be spoken in
  // pieces. It fills the field and never submits: the user reads back what
  // was heard before it goes anywhere.
  useVoiceScreenActions({
    composeText: (spoken) => {
      setResponse((prev) => (prev ? `${prev} ${spoken}` : spoken));
      return true;
    },
  });
  const [caption, setCaption] = useState((echo?.postType === 'photo' || echo?.postType === 'video') ? withoutPlaceholderCaption(echo?.prompt) : '');
  const [tagsRaw, setTagsRaw] = useState((echo?.hashtags ?? []).join(', '));
  const [saving, setSaving] = useState(false);

  const [imageUrls, setImageUrls] = useState<string[]>(echo?.mediaUris?.length ? echo.mediaUris : ['']);
  const [videoUrl, setVideoUrl] = useState(echo?.videoUri ?? '');
  const [pollQuestion, setPollQuestion] = useState(echo?.poll?.question ?? '');
  const [pollOptions, setPollOptions] = useState<string[]>(echo?.poll?.options.map(o => o.text) ?? ['', '']);
  const [pollDurationHours, setPollDurationHours] = useState(24);
  // The song can be added, changed or removed here; before, an edit could not touch it.
  const [music, setMusic] = useState<Song | null>(echo?.musicTitle
    ? { title: echo.musicTitle, artist: echo.musicArtist ?? '', url: echo.musicUrl ?? '', coverArt: echo.musicCoverUrl }
    : null);
  // Sent only when changed: this device's copy of the post may not know a song
  // added elsewhere, and saving it unchanged must not clear that song.
  const [musicChanged, setMusicChanged] = useState(false);
  const [musicPickerOpen, setMusicPickerOpen] = useState(false);
  const musicCover = useSpotifyCover(spotifyTrackId(music?.url), music?.coverArt);

  useEffect(() => {
    if (!echo) { Alert.alert('Not found', 'This echo no longer exists.'); router.back(); }
  }, [echo, router]);

  const validImages = imageUrls.filter(u => u.trim().length > 0);

  const canSave = (() => {
    if (saving) return false;
    switch (postType) {
      case 'text': return prompt.trim().length > 0 && response.trim().length > 0;
      case 'photo': return validImages.length > 0;
      case 'video': return videoUrl.trim().length > 0;
      case 'poll': return pollQuestion.trim().length > 0 && pollOptions.filter(o => o.trim()).length >= 2;
    }
  })();

  const addImageUrl = () => { if (imageUrls.length < MAX_POST_PHOTOS) setImageUrls(p => [...p, '']); };
  const updateImageUrl = (idx: number, val: string) => setImageUrls(p => p.map((u, i) => i === idx ? val : u));
  const removeImageUrl = (idx: number) => setImageUrls(p => p.filter((_, i) => i !== idx).concat(p.length === 1 ? [''] : []));

  const addPollOption = () => { if (pollOptions.length < 4) setPollOptions(p => [...p, '']); };
  const updatePollOption = (idx: number, t: string) => setPollOptions(p => p.map((o, i) => i === idx ? t : o));
  const removePollOption = (idx: number) => { if (pollOptions.length > 2) setPollOptions(p => p.filter((_, i) => i !== idx)); };

  const handleSave = async () => {
    if (!canSave || !echo) return;
    const hashtags = tagsRaw.split(/[\s,]+/).map(t => t.replace(/^#/, '').trim()).filter(Boolean);
    const updates: Partial<typeof echo> = {
      postType, hashtags,
      ...(musicChanged ? {
        musicTitle: music?.title, musicArtist: music?.artist || undefined,
        musicUrl: music?.url || undefined, musicCoverUrl: music?.coverArt,
      } : {}),
    };
    // What goes to the server as the post's media list; left undefined when this edit does not change it.
    let storedMediaUrls: string[] | undefined;

    switch (postType) {
      case 'text':
        Object.assign(updates, { prompt: prompt.trim(), response: response.trim(), mediaUris: undefined, videoUri: undefined, poll: undefined });
        break;
      case 'photo': {
        // A post that mixes photos and a video keeps its video: it is not editable here,
        // and saving only the photo list used to delete it from the post.
        const keptVideo = echo.mediaItems?.find(i => i.kind === 'video')?.uri;
        Object.assign(updates, {
          // An empty caption stays empty: the placeholder this used to save was shown as if written.
          prompt: caption.trim(), response: '', mediaUris: validImages, poll: undefined,
          videoUri: keptVideo,
          mediaItems: keptVideo
            ? [...validImages.map(uri => ({ kind: 'photo' as const, uri })), { kind: 'video' as const, uri: keptVideo }]
            : undefined,
        });
        storedMediaUrls = orderedMediaUrls(validImages, keptVideo);
        break;
      }
      case 'video':
        Object.assign(updates, { prompt: caption.trim(), response: '', videoUri: videoUrl.trim(), mediaUris: undefined, poll: undefined });
        break;
      case 'poll': {
        const options: PollOption[] = pollOptions.filter(o => o.trim()).map((o, i) => {
          const existing = echo.poll?.options[i];
          return { id: existing?.id ?? `opt_${i}`, text: o.trim(), votes: existing?.votes ?? 0 };
        });
        const endsAt = echo.poll?.endsAt ?? new Date(Date.now() + pollDurationHours * 3600000).toISOString();
        Object.assign(updates, { prompt: pollQuestion.trim(), response: '', mediaUris: undefined, videoUri: undefined, poll: { question: pollQuestion.trim(), options, totalVotes: echo.poll?.totalVotes ?? 0, userVote: echo.poll?.userVote, endsAt } });
        break;
      }
    }

    setSaving(true);

    // Remote-first: confirm the server accepted the edit BEFORE mutating local
    // state. On failure, keep the user on the editor with their buffer intact —
    // no false "updated" success, no local/server drift.
    if (isSupabaseRemote()) {
      try {
        await updateRemoteEcho(echo.id, {
          // Sent even when empty: a caption the author cleared must clear the title too. With
          // `|| undefined` the column was left out of the UPDATE and the old caption lived on in
          // notification quotes, search and shared-link previews. (Before 2026-12-03 an empty
          // caption was saved as 'Photo post', which overwrote it.)
          title: updates.prompt !== undefined ? updates.prompt.trim().slice(0, 80) : undefined,
          prompt: updates.prompt,
          response: updates.response,
          media_urls: storedMediaUrls,
          ...(musicChanged
            ? musicColumnsForUpdate(music ? { musicTitle: music.title, musicArtist: music.artist, musicUrl: music.url } : null)
            : {}),
        });
      } catch (e) {
        setSaving(false);
        Alert.alert('Save failed', friendlyWriteError(e));
        return;
      }
    }

    updateEcho(echo.id, updates);
    qc.invalidateQueries({ queryKey: ['feed'] });
    qc.invalidateQueries({ queryKey: ['profile'] });
    showToast('Echo updated.', 'Saved');
    setSaving(false);
    router.back();
  };

  if (!echo) return null;

  const s = {
    surface: { backgroundColor: colors.surface, borderRadius: radius.card, borderWidth: 1, borderColor: colors.border },
    label: { color: colors.textMuted, fontSize: fontSizes.caption, fontWeight: '600' as const, marginBottom: 8, marginLeft: 4 },
  };

  return (
    <ResponsiveScreen>
      <ScreenHeader
        title={ttx("Edit Echo")}
        right={
          <Button label={ttx("Save")} onPress={handleSave} size="compact" disabled={!canSave} loading={saving} leftIcon={Check} style={{ marginRight: 6 }} />
        }
      />

      <View style={{ flexDirection: 'row', paddingHorizontal: 16, paddingVertical: 10, gap: 8 }}>
        {POST_TYPES.map(({ key, label, Icon }) => {
          const active = postType === key;
          return (
            <Pressable key={key} onPress={() => setPostType(key)} style={{ flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', paddingVertical: 8, gap: 4, borderRadius: radius.full, backgroundColor: active ? colors.accent : colors.surface, borderWidth: 1, borderColor: active ? colors.accent : colors.border }}>
              <Icon color={active ? colors.onAccent : colors.textMuted} size={13} />
              <Text style={{ color: active ? colors.onAccent : colors.textMuted, fontWeight: '600', fontSize: fontSizes.caption }}>{label}</Text>
            </Pressable>
          );
        })}
      </View>

      <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
        <ScrollView style={{ flex: 1, paddingHorizontal: 16 }} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">

          <Animated.View entering={animation(FadeInDown.delay(30).duration(220))} style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 16, marginTop: 4 }}>
            <View style={{ marginRight: 10 }}>
              <Avatar name={username || '?'} color={avatarColor} url={avatarUrl} size={40} />
            </View>
            <View>
              <Text style={{ color: colors.text, fontWeight: '700', fontSize: fontSizes.body }}>{displayName || username || 'You'}</Text>
              <Text style={{ color: colors.textMuted, fontSize: fontSizes.caption }}>@{username || 'anonymous'}</Text>
            </View>
          </Animated.View>

          {postType === 'text' && (
            <Animated.View entering={animation(FadeIn.duration(80))}>
              <Text style={s.label}>{ttx("Question")}</Text>
              <View style={[s.surface, { padding: 14, marginBottom: 14 }]}>
                <TextInput multiline value={prompt} onChangeText={setPrompt} placeholder={ttx("What did you want to know?")} placeholderTextColor={colors.textMuted} maxLength={280} style={{ color: colors.text, fontSize: fontSizes.body, minHeight: 56 }} />
                <Text style={{ color: colors.textMuted, fontSize: fontSizes.caption, textAlign: 'right', marginTop: 4 }}>{prompt.length}/280</Text>
              </View>
              <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 8, marginLeft: 4, gap: 6 }}>
                <Lightning color={colors.accent} size={ICON_SIZE.xs} />
                <Text style={[s.label, { marginBottom: 0 }]}>{ttx("Answer / Insight")}</Text>
              </View>
              <View style={[s.surface, { padding: 14, marginBottom: 14 }]}>
                <TextInput multiline value={response} onChangeText={setResponse} placeholder={ttx("The key insight or answer…")} placeholderTextColor={colors.textMuted} maxLength={1000} style={{ color: colors.text, fontSize: fontSizes.body, minHeight: 110 }} />
                <Text style={{ color: colors.textMuted, fontSize: fontSizes.caption, textAlign: 'right', marginTop: 4 }}>{response.length}/1000</Text>
              </View>
            </Animated.View>
          )}

          {postType === 'photo' && (
            <Animated.View entering={animation(FadeIn.duration(80))}>
              <Text style={s.label}>{ttx("Image URLs (up to 4)")}</Text>
              <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 8, gap: 6 }}>
                <Link color={colors.textMuted} size={ICON_SIZE.xs} />
                <Text style={{ color: colors.textMuted, fontSize: fontSizes.caption }}>{ttx("Paste direct image links")}</Text>
              </View>
              {imageUrls.map((url, idx) => (
                <View key={idx} style={[s.surface, { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, paddingVertical: 4, marginBottom: 8 }]}>
                  <TextInput value={url} onChangeText={v => updateImageUrl(idx, v)} placeholder={`https://... (image ${idx + 1})`} placeholderTextColor={colors.textMuted} autoCapitalize="none" autoCorrect={false} style={{ flex: 1, color: colors.text, fontSize: fontSizes.small, paddingVertical: 12 }} />
                  {imageUrls.length > 1 && <Pressable onPress={() => removeImageUrl(idx)} style={{ padding: 4 }}><X color={colors.textMuted} size={ICON_SIZE.sm} /></Pressable>}
                </View>
              ))}
              {validImages.length > 0 && (
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 12 }}>
                  {validImages.map((uri, idx) => (
                    <View key={idx} style={{ width: validImages.length === 1 ? '100%' : '48%', aspectRatio: validImages.length === 1 ? 16 / 9 : 1, borderRadius: radius.card, overflow: 'hidden', backgroundColor: colors.surfaceHover }}>
                      <Image source={{ uri }} style={{ width: '100%', height: '100%' }} contentFit="cover" cachePolicy="memory-disk" />
                    </View>
                  ))}
                </View>
              )}
              {imageUrls.length < 4 && (
                <TouchableOpacity onPress={addImageUrl} style={[s.surface, { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', paddingVertical: 12, marginBottom: 14, gap: 6, borderStyle: 'dashed' }]}>
                  <Plus color={colors.textMuted} size={ICON_SIZE.sm} />
                  <Text style={{ color: colors.textMuted, fontSize: fontSizes.body }}>{ttx("Add image URL")}</Text>
                </TouchableOpacity>
              )}
              <Text style={s.label}>{ttx("Caption (optional)")}</Text>
              <View style={[s.surface, { padding: 14, marginBottom: 14 }]}>
                <TextInput multiline value={caption} onChangeText={setCaption} placeholder={ttx("Add a caption…")} placeholderTextColor={colors.textMuted} maxLength={300} style={{ color: colors.text, fontSize: fontSizes.body, minHeight: 56 }} />
              </View>
            </Animated.View>
          )}

          {postType === 'video' && (
            <Animated.View entering={animation(FadeIn.duration(80))}>
              <Text style={s.label}>{ttx("Video URL")}</Text>
              <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 8, gap: 6 }}>
                <Link color={colors.textMuted} size={ICON_SIZE.xs} />
                <Text style={{ color: colors.textMuted, fontSize: fontSizes.caption }}>{ttx("Paste a direct .mp4 or video link")}</Text>
              </View>
              <View style={[s.surface, { paddingHorizontal: 14, paddingVertical: 4, marginBottom: 14 }]}>
                <TextInput value={videoUrl} onChangeText={setVideoUrl} placeholder={ttx("https://example.com/video.mp4")} placeholderTextColor={colors.textMuted} autoCapitalize="none" autoCorrect={false} style={{ color: colors.text, fontSize: fontSizes.small, paddingVertical: 14 }} />
              </View>
              {videoUrl.trim().length > 0 && (
                <View style={{ marginBottom: 14, borderRadius: radius.card, overflow: 'hidden', height: 160, backgroundColor: colors.surfaceHover, alignItems: 'center', justifyContent: 'center' }}>
                  <VideoCamera color={colors.textMuted} size={40} />
                  <Text style={{ color: colors.textMuted, fontSize: fontSizes.caption, marginTop: 8 }}>{ttx("Video URL set")}</Text>
                </View>
              )}
              <Text style={s.label}>{ttx("Caption (optional)")}</Text>
              <View style={[s.surface, { padding: 14, marginBottom: 14 }]}>
                <TextInput multiline value={caption} onChangeText={setCaption} placeholder={ttx("Add a caption…")} placeholderTextColor={colors.textMuted} maxLength={300} style={{ color: colors.text, fontSize: fontSizes.body, minHeight: 56 }} />
              </View>
            </Animated.View>
          )}

          {postType === 'poll' && (
            <Animated.View entering={animation(FadeIn.duration(80))}>
              <Text style={s.label}>{ttx("Question")}</Text>
              <View style={[s.surface, { padding: 14, marginBottom: 16 }]}>
                <TextInput value={pollQuestion} onChangeText={setPollQuestion} placeholder={ttx("Ask your community something…")} placeholderTextColor={colors.textMuted} maxLength={140} style={{ color: colors.text, fontSize: fontSizes.body }} />
              </View>
              <Text style={s.label}>{ttx("Options")}</Text>
              {pollOptions.map((opt, idx) => (
                <View key={idx} style={[s.surface, { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14, paddingVertical: 2, marginBottom: 8 }]}>
                  <TextInput value={opt} onChangeText={t => updatePollOption(idx, t)} placeholder={`Option ${idx + 1}`} placeholderTextColor={colors.textMuted} maxLength={80} style={{ flex: 1, color: colors.text, fontSize: fontSizes.body, paddingVertical: 12 }} />
                  {pollOptions.length > 2 && <Pressable onPress={() => removePollOption(idx)} style={{ padding: 4 }}><X color={colors.textMuted} size={ICON_SIZE.sm} /></Pressable>}
                </View>
              ))}
              {pollOptions.length < 4 && (
                <TouchableOpacity onPress={addPollOption} style={[s.surface, { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', paddingVertical: 12, marginBottom: 16, gap: 6, borderStyle: 'dashed' }]}>
                  <Plus color={colors.textMuted} size={ICON_SIZE.sm} />
                  <Text style={{ color: colors.textMuted, fontSize: fontSizes.body }}>{ttx("Add option")}</Text>
                </TouchableOpacity>
              )}
              {!echo.poll?.endsAt && (
                <>
                  <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 8, gap: 6 }}>
                    <Clock color={colors.textMuted} size={ICON_SIZE.xs} />
                    <Text style={[s.label, { marginBottom: 0 }]}>{ttx("Duration")}</Text>
                  </View>
                  <View style={{ flexDirection: 'row', gap: 8, marginBottom: 16 }}>
                    {POLL_DURATIONS.map(d => {
                      const active = pollDurationHours === d.hours;
                      return (
                        <Pressable key={d.hours} onPress={() => setPollDurationHours(d.hours)} style={{ flex: 1, alignItems: 'center', paddingVertical: 10, borderRadius: radius.full, backgroundColor: active ? colors.accent : colors.surface, borderWidth: 1, borderColor: active ? colors.accent : colors.border }}>
                          <Text style={{ color: active ? colors.onAccent : colors.textMuted, fontWeight: '600', fontSize: fontSizes.small }}>{d.label}</Text>
                        </Pressable>
                      );
                    })}
                  </View>
                </>
              )}
            </Animated.View>
          )}

          <Animated.View entering={animation(FadeInDown.delay(40).duration(220))}>
            <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 8, gap: 6 }}>
              <MusicNotes color={colors.textMuted} size={ICON_SIZE.xs} />
              <Text style={[s.label, { marginBottom: 0 }]}>{ttx("Music")}</Text>
            </View>
            {music ? (
              <View style={[s.surface, { flexDirection: 'row', alignItems: 'center', padding: 10, gap: 10, marginBottom: 16 }]}>
                <Pressable
                  onPress={() => setMusicPickerOpen(true)}
                  accessibilityRole="button"
                  accessibilityLabel={`${songLine(music.title, music.artist)}. ${ttx("Change song")}`}
                  style={{ flex: 1 }}
                >
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                    <View style={{ width: 44, height: 44, borderRadius: 4, overflow: 'hidden', backgroundColor: colors.surfaceHover, alignItems: 'center', justifyContent: 'center' }}>
                      {musicCover
                        ? <Image source={{ uri: musicCover }} style={{ width: '100%', height: '100%' }} contentFit="contain" />
                        : <MusicNotes color={colors.accent} size={ICON_SIZE.md} weight="fill" />}
                    </View>
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text style={{ color: colors.text, fontWeight: '600', fontSize: fontSizes.body }} numberOfLines={1}>{music.title}</Text>
                      {!!music.artist && <Text style={{ color: colors.textMuted, fontSize: fontSizes.caption }} numberOfLines={1}>{music.artist}</Text>}
                    </View>
                    <SpotifyLogo color={SPOTIFY_GREEN} size={18} weight="fill" />
                  </View>
                </Pressable>
                <Pressable
                  onPress={() => { setMusic(null); setMusicChanged(true); }}
                  accessibilityRole="button"
                  accessibilityLabel={ttx("Remove music")}
                  hitSlop={10}
                  style={{ padding: 6 }}
                >
                  <X color={colors.textMuted} size={ICON_SIZE.sm} />
                </Pressable>
              </View>
            ) : (
              <TouchableOpacity
                onPress={() => setMusicPickerOpen(true)}
                accessibilityRole="button"
                style={[s.surface, { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', paddingVertical: 12, marginBottom: 16, gap: 6, borderStyle: 'dashed' }]}
              >
                <Plus color={colors.textMuted} size={ICON_SIZE.sm} />
                <Text style={{ color: colors.textMuted, fontSize: fontSizes.body }}>{ttx("Add music")}</Text>
              </TouchableOpacity>
            )}
          </Animated.View>

          <Animated.View entering={animation(FadeInDown.delay(50).duration(220))}>
            <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 8, gap: 6 }}>
              <Hash color={colors.textMuted} size={ICON_SIZE.xs} />
              <Text style={[s.label, { marginBottom: 0 }]}>{ttx("Tags")}</Text>
            </View>
            <View style={[s.surface, { padding: 12, marginBottom: 16 }]}>
              <TextInput value={tagsRaw} onChangeText={setTagsRaw} placeholder={ttx("ai, react, tips")} placeholderTextColor={colors.textMuted} autoCapitalize="none" style={{ color: colors.text, fontSize: fontSizes.body }} />
            </View>
          </Animated.View>

          <View style={{ height: 32 }} />
        </ScrollView>
      </KeyboardAvoidingView>
      <MusicPickerModal
        visible={musicPickerOpen}
        onClose={() => setMusicPickerOpen(false)}
        onSelect={(song) => { setMusic(song); setMusicChanged(true); setMusicPickerOpen(false); }}
      />
    </ResponsiveScreen>
  );
}
