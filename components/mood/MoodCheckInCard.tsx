import React, { useEffect, useRef, useState } from 'react';
import { AppState, Pressable, Text, View } from 'react-native';
import { useTheme } from '../../lib/ui/theme';
import { useResponsiveLayout } from '../../lib/ui/responsive';
import { ttx } from '../../lib/i18n/i18n';
import { useAppStore } from '../../store/useAppStore';
import { confirmAction } from '../../lib/ui/confirm';
import { afterMoodRecorded } from '../../lib/ai/personalNudges';
import {
  dismissCheckInToday, hasAnsweredSharing, isCheckInDue, markSharingAnswered, recordMood,
} from '../../lib/retention/mood';
import { type MoodLevel, checkInReply, levelToTone } from '../../lib/notifications/moodCopy';
import { localDayKey } from '../../lib/retention/engagementModel';

const FACES: { level: MoodLevel; face: string; label: string }[] = [
  { level: 1, face: '\u{1F61E}', label: 'Feeling rough' },
  { level: 2, face: '\u{1F615}', label: 'Feeling low' },
  { level: 3, face: '\u{1F610}', label: 'Feeling okay' },
  { level: 4, face: '\u{1F642}', label: 'Feeling good' },
  { level: 5, face: '\u{1F604}', label: 'Feeling great' },
];

const FACE_SIZE = 52;

/**
 * A once-a-day, one-tap mood check-in on Home.
 *
 * The tap is stored on the phone and steers how EchoX's notifications sound.
 * Nothing else reads it. The first tap also asks, once, whether a coarse tone
 * (never the mood itself) may be shared so push notifications can match; either
 * answer still records the mood and still tailors this phone's own reminders.
 */
export function MoodCheckInCard() {
  const { colors, font, fontSizes } = useTheme();
  const layout = useResponsiveLayout();
  const personalizedNotifications = useAppStore(s => s.personalizedNotifications);
  const proactiveAiEnabled = useAppStore(s => s.proactiveAiEnabled);
  const setMoodToneSharing = useAppStore(s => s.setMoodToneSharing);

  const [due, setDue] = useState(() => isCheckInDue());
  const [reply, setReply] = useState<string | null>(null);
  // A second tap while the sharing question is open must not record twice.
  const busy = useRef(false);
  // The day the reply was shown, so a Home tab kept alive overnight asks again.
  const repliedOn = useRef<string | null>(null);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state !== 'active') return;
      const today = localDayKey(new Date());
      if (repliedOn.current !== null && repliedOn.current !== today) {
        repliedOn.current = null;
        setReply(null);
      }
      if (repliedOn.current === null) setDue(isCheckInDue());
    });
    return () => sub.remove();
  }, []);

  if (!due && reply === null) return null;

  const onTap = async (level: MoodLevel) => {
    if (busy.current) return;
    busy.current = true;
    try {
      if (!hasAnsweredSharing()) {
        const share = await confirmAction({
          title: ttx('Let EchoX pick how its notifications sound?'),
          message: ttx('Your mood stays on this phone. If you say yes, only a tone (gentle, playful or hype) is sent, and it expires in 36 hours. Cancel keeps everything on this phone.'),
          confirmLabel: ttx('Yes, share the tone'),
        });
        setMoodToneSharing(share);
        markSharingAnswered();
      }
      recordMood(level);
      repliedOn.current = localDayKey(new Date());
      setReply(checkInReply(levelToTone(level), Math.random));
      setDue(false);
      void afterMoodRecorded({
        personalizedConsented: personalizedNotifications,
        nudgesEnabled: proactiveAiEnabled,
      });
    } finally {
      busy.current = false;
    }
  };

  const onDismiss = () => {
    dismissCheckInToday();
    setDue(false);
  };

  return (
    <View style={{ marginHorizontal: layout.gutter, marginTop: 4, marginBottom: 6 }}>
      <View
        style={{
          borderRadius: 20,
          borderWidth: 1,
          borderColor: colors.border,
          backgroundColor: colors.surface,
          paddingHorizontal: 18,
          paddingVertical: 16,
        }}
      >
        {reply !== null ? (
          <Text style={[font.bodyMedium, { color: colors.text, fontSize: fontSizes.body }]}>{reply}</Text>
        ) : (
          <>
            <Text style={[font.bodySemibold, { color: colors.text, fontSize: fontSizes.body }]}>
              {ttx('How are you today?')}
            </Text>
            <Text style={[font.bodyMedium, { color: colors.textSecondary, fontSize: fontSizes.meta, marginTop: 2 }]}>
              {ttx('One tap. It shapes how EchoX talks to you.')}
            </Text>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 14 }}>
              {FACES.map(f => (
                <Pressable
                  key={f.level}
                  onPress={() => { void onTap(f.level); }}
                  accessibilityRole="button"
                  accessibilityLabel={ttx(f.label)}
                  style={({ pressed }) => ({
                    width: FACE_SIZE,
                    height: FACE_SIZE,
                    borderRadius: FACE_SIZE / 2,
                    borderWidth: 1,
                    borderColor: colors.border,
                    alignItems: 'center',
                    justifyContent: 'center',
                    opacity: pressed ? 0.6 : 1,
                  })}
                >
                  <Text style={{ fontSize: 26 }}>{f.face}</Text>
                </Pressable>
              ))}
            </View>
            <Pressable
              onPress={onDismiss}
              hitSlop={12}
              accessibilityRole="button"
              accessibilityLabel={ttx('Not now')}
              style={({ pressed }) => ({ alignSelf: 'flex-start', marginTop: 12, opacity: pressed ? 0.5 : 1 })}
            >
              <Text style={[font.bodyMedium, { color: colors.textMuted, fontSize: fontSizes.meta }]}>
                {ttx('Not now')}
              </Text>
            </Pressable>
          </>
        )}
      </View>
    </View>
  );
}
