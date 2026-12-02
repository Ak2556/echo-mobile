import React from 'react';
import { KeyboardAvoidingView as RNKeyboardAvoidingView, Platform, type KeyboardAvoidingViewProps } from 'react-native';
import Animated, { useAnimatedKeyboard, useAnimatedStyle } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

/**
 * Keeps the bottom of a screen (a composer, a Save button) above the keyboard.
 *
 * React Native's own view left the comment box half under the keyboard on both platforms: on Android the
 * app draws edge to edge, so the system no longer resizes the window and the height it reads is too
 * small; on iOS its arithmetic on the view's frame came out short as well. This pads the screen by the
 * keyboard's real height instead, following the keyboard as it slides.
 *
 * Only for full-screen routes. A view inside a Modal has its own window and is already moved by it.
 */
function KeyboardAvoider({ style, children, onLayout, testID }: KeyboardAvoidingViewProps) {
  const keyboard = useAnimatedKeyboard({ isNavigationBarTranslucentAndroid: true, isStatusBarTranslucentAndroid: true });
  const { bottom } = useSafeAreaInsets();
  // The screen's own bottom inset sits under the keyboard when it is open, so it is not padded twice.
  const lift = useAnimatedStyle(() => ({ paddingBottom: Math.max(0, keyboard.height.value - bottom) }));
  return (
    <Animated.View style={[style, lift]} onLayout={onLayout} testID={testID}>
      {children}
    </Animated.View>
  );
}

export function KeyboardAvoidingView(props: KeyboardAvoidingViewProps) {
  // Web (and the test renderer) have no native keyboard to follow.
  if (Platform.OS === 'android' || Platform.OS === 'ios') return <KeyboardAvoider {...props} />;
  return <RNKeyboardAvoidingView {...props} />;
}
