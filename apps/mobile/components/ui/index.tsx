import Ionicons from '@expo/vector-icons/Ionicons';
import { cva, type VariantProps } from 'class-variance-authority';
import { router, useFocusEffect } from 'expo-router';
import { setStatusBarStyle } from 'expo-status-bar';
import { cssInterop } from 'nativewind';
import {
  Children,
  forwardRef,
  useCallback,
  useEffect,
  useRef,
  useState,
  type ComponentProps,
  type PropsWithChildren,
  type ReactNode,
} from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  Text as RNText,
  RefreshControl,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
  type PressableProps,
  type StyleProp,
  type TextInputProps,
  type TextProps,
  type ViewProps,
  type ViewStyle,
} from 'react-native';
import Animated, {
  Easing,
  FadeIn,
  FadeInDown,
  FadeOut,
  SlideInDown,
  SlideOutDown,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { colors, shadow, type Tone, toneColors } from '@/lib/theme';

import { Glass, GlassScope } from './glass';

/**
 * F-805 design system on NativeWind + shared tokens (ADR-003: in-house, no UI kit). Unslop pass: a back-office
 * ledger — graphite surfaces, hairlines, one type scale (tailwind.config.js `fontSize`), weights 400/500 (600 rarely),
 * KBS orange only for the primary action, the selection and one key figure. Every component keeps text labels visible
 * (REQ-20 §20.2) and ≥44pt touch targets (REQ-20 §20.5).
 */

/** Shared easing + durations (one curve everywhere). */
export const EASE = Easing.bezier(0.22, 1, 0.36, 1);

cssInterop(Animated.View, { className: 'style' });

const cx = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(' ');

/* ───────────────────────── Typography ───────────────────────── */

export function Text({ className, ...props }: TextProps & { className?: string }) {
  return <RNText className={cx('font-normal text-base text-ink', className)} {...props} />;
}
export function Heading({ className, ...props }: TextProps & { className?: string }) {
  return (
    <RNText
      accessibilityRole="header"
      className={cx('font-medium text-xl text-ink', className)}
      {...props}
    />
  );
}
export function Display({ className, ...props }: TextProps & { className?: string }) {
  return (
    <RNText className={cx('font-medium text-3xl text-ink tabular-nums', className)} {...props} />
  );
}
export function Muted({ className, ...props }: TextProps & { className?: string }) {
  return <RNText className={cx('font-normal text-sm text-[#525252]', className)} {...props} />;
}
export function Overline({ className, ...props }: TextProps & { className?: string }) {
  return <RNText className={cx('font-medium text-xs text-[#737373]', className)} {...props} />;
}
export function Label({ className, ...props }: TextProps & { className?: string }) {
  return <RNText className={cx('mb-1.5 font-medium text-sm text-ink', className)} {...props} />;
}
/** Thin bar that empties as a wait runs down (`pct` = share of the wait still left). Decorative: pair it with text. */
export function WaitBar({ pct }: { pct: number }) {
  return (
    <View
      className="h-1 w-full overflow-hidden rounded-full bg-raised"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <View
        className="h-full rounded-full bg-brand"
        style={{ width: `${Math.max(0, Math.min(100, pct))}%` }}
      />
    </View>
  );
}

export function ErrorText({ children }: PropsWithChildren) {
  if (!children) return null;
  return (
    <View
      accessibilityRole="alert"
      className="flex-row items-start gap-2 rounded-lg bg-[#FDEDEC] px-3 py-2.5"
    >
      <Ionicons
        name="alert-circle-outline"
        size={16}
        color={colors.danger}
        style={{ marginTop: 1 }}
      />
      <RNText className="flex-1 font-normal text-sm text-[#B42318]">{children}</RNText>
    </View>
  );
}

/* ───────────────────────── Icons & surfaces ───────────────────────── */

export type IconName = ComponentProps<typeof Ionicons>['name'];
export function Icon({
  name,
  size = 18,
  color = colors.muted,
  style,
}: {
  name: IconName;
  size?: number;
  color?: string;
  style?: ComponentProps<typeof Ionicons>['style'];
}) {
  return <Ionicons name={name} size={size} color={color} style={style} />;
}

/**
 * Kept for older call sites: draws a solid surface (the last stop, or the raised graphite step). Hue gradients are
 * not used on surfaces any more — only the credit-card art keeps a material gradient.
 */
export function Gradient({
  colors: stops,
  angle,
  style,
  className,
  children,
  ...props
}: ViewProps & { colors?: readonly string[]; angle?: number; className?: string }) {
  void angle;
  return (
    <View
      {...props}
      className={className}
      style={[{ backgroundColor: stops?.[stops.length - 1] ?? colors.raised }, style]}
    >
      {children}
    </View>
  );
}

/**
 * The app-wide pressable. F-818: a plain `Pressable` (NativeWind styles it natively) with an opacity press state —
 * on Android the Reanimated-wrapped version dropped its className styles (buttons drew with no background or height).
 * `scaleTo` is accepted for older call sites and ignored.
 */
export function PressableScale({
  className,
  style,
  children,
  disabled,
  scaleTo,
  ...props
}: PressableProps & {
  className?: string;
  scaleTo?: number;
  style?: StyleProp<ViewStyle>;
  children?: ReactNode;
}) {
  void scaleTo;
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      className={cx('active:opacity-80', className)}
      style={style}
      {...props}
    >
      {children}
    </Pressable>
  );
}

/**
 * F-818: focus a field (open the keyboard) only after the screen's `Appear` entrance has finished. On Android the
 * keyboard re-lays out the screen; if that lands mid-animation, later `Appear` items (the submit button) can stay
 * invisible. Use instead of `autoFocus`.
 */
export function useDeferredFocus<T extends { focus(): void }>(delayMs = 650) {
  const ref = useRef<T>(null);
  useEffect(() => {
    const t = setTimeout(() => ref.current?.focus(), delayMs);
    return () => clearTimeout(t);
  }, [delayMs]);
  return ref;
}

/** Staggered entrance for list items / sections. */
export function Appear({
  index = 0,
  className,
  style,
  children,
}: PropsWithChildren<{ index?: number; className?: string; style?: StyleProp<ViewStyle> }>) {
  return (
    // F-818: classes go on a plain View — className on Reanimated views is not applied on Android
    <Animated.View
      entering={FadeInDown.delay(Math.min(index, 6) * 40)
        .duration(320)
        .easing(EASE)}
      style={style}
    >
      <View className={className}>{children}</View>
    </Animated.View>
  );
}

export { Glass, GlassScope } from './glass';

/* ───────────────────────── Buttons ───────────────────────── */

const buttonVariants = cva('flex-row items-center justify-center gap-2 rounded-lg px-5', {
  variants: {
    variant: {
      /** F-820: the primary action is the accent on every screen (#C2410C, white text 5.2:1) */
      default: 'bg-gold',
      /** same as default — kept for older call sites */
      gold: 'bg-gold',
      secondary: 'bg-raised',
      outline: 'border border-[#DDD8D1] bg-white',
      destructive: 'bg-[#B42318]',
      ghost: 'px-3',
      light: 'border border-white/25 bg-white/10',
    },
    size: { sm: 'h-11 px-4', md: 'h-14', lg: 'h-14' },
  },
  defaultVariants: { variant: 'default', size: 'md' },
});
const buttonText = cva('font-medium', {
  variants: {
    variant: {
      default: 'text-white',
      gold: 'text-white',
      secondary: 'text-brand',
      outline: 'text-ink',
      destructive: 'text-white',
      ghost: 'text-brand',
      light: 'text-white',
    },
    size: { sm: 'text-md', md: 'text-base', lg: 'text-base' },
  },
  defaultVariants: { variant: 'default', size: 'md' },
});
/** Filled variants go flat neutral when disabled (not a faded copy of the action colour). */
const FILLED = new Set(['default', 'gold', 'destructive']);
const BUTTON_FG: Record<string, string> = {
  default: '#fff',
  gold: '#fff',
  secondary: colors.brand,
  outline: colors.ink,
  destructive: '#fff',
  ghost: colors.brand,
  light: '#fff',
};

export function Button({
  title,
  variant,
  size,
  className,
  disabled,
  loading,
  icon,
  iconRight,
  style,
  ...props
}: PressableProps &
  VariantProps<typeof buttonVariants> & {
    title: string;
    className?: string;
    loading?: boolean;
    icon?: IconName;
    iconRight?: IconName;
    style?: StyleProp<ViewStyle>;
  }) {
  const v = variant ?? 'default';
  const off = !!disabled && !loading;
  const flat = off && FILLED.has(v);
  const fg = flat ? '#A39E97' : (BUTTON_FG[v] ?? '#fff');
  const fill: StyleProp<ViewStyle> = flat
    ? { backgroundColor: '#E9E6E1' }
    : v === 'default' || v === 'gold'
      ? { backgroundColor: colors.gold }
      : null;
  return (
    <PressableScale
      accessibilityRole="button"
      // needed: without a label Android keeps reading only "busy" after loading ends
      accessibilityLabel={title}
      accessibilityState={{ disabled: !!disabled, busy: !!loading }}
      disabled={disabled || loading}
      className={cx(buttonVariants({ variant, size }), off && !flat && 'opacity-45', className)}
      style={[fill, style]}
      {...props}
    >
      {loading ? (
        <ActivityIndicator color={fg} size="small" />
      ) : icon ? (
        <Ionicons name={icon} size={size === 'sm' ? 16 : 18} color={fg} />
      ) : null}
      <RNText
        numberOfLines={1}
        className={buttonText({ variant, size })}
        style={flat ? { color: fg } : undefined}
      >
        {title}
      </RNText>
      {iconRight && !loading ? (
        <Ionicons name={iconRight} size={size === 'sm' ? 16 : 18} color={fg} />
      ) : null}
    </PressableScale>
  );
}

export function IconButton({
  icon,
  onPress,
  label,
  tone = 'plain',
  badge,
  size = 44,
  color,
}: {
  icon: IconName;
  onPress?: () => void;
  label: string;
  tone?: 'plain' | 'light' | 'soft';
  badge?: number;
  size?: number;
  color?: string;
}) {
  const bg =
    tone === 'light'
      ? 'bg-white/10 border border-white/20'
      : tone === 'soft'
        ? 'bg-raised'
        : 'bg-white';
  const fg = color ?? (tone === 'light' ? '#fff' : colors.ink);
  return (
    <PressableScale
      accessibilityLabel={badge ? `${label}, ${badge} unread` : label}
      onPress={onPress}
      hitSlop={6}
      className={cx('items-center justify-center rounded-full', bg)}
      style={{ width: size, height: size }}
    >
      <Ionicons name={icon} size={20} color={fg} />
      {badge ? (
        <View className="absolute -right-1 -top-1 h-5 min-w-5 items-center justify-center rounded-full border-2 border-white bg-gold px-1">
          <RNText className="font-medium text-xs text-white tabular-nums">
            {badge > 99 ? '99+' : badge}
          </RNText>
        </View>
      ) : null}
    </PressableScale>
  );
}

/* ───────────────────────── Inputs ───────────────────────── */

export const Input = forwardRef<
  TextInput,
  TextInputProps & {
    className?: string;
    label?: string;
    icon?: IconName;
    prefix?: string;
    error?: string | null;
    hint?: string;
    right?: ReactNode;
    inputClassName?: string;
  }
>(function Input(
  {
    className,
    label,
    icon,
    prefix,
    error,
    hint,
    right,
    inputClassName,
    onFocus,
    onBlur,
    multiline,
    ...props
  },
  ref,
) {
  const [focused, setFocused] = useState(false);
  return (
    <View className={label || hint || error ? 'gap-0' : undefined}>
      {label ? <Label>{label}</Label> : null}
      <View
        className={cx(
          'flex-row items-center gap-3 rounded-lg border-[1.5px] bg-white px-4',
          multiline ? 'min-h-24 items-start py-3' : 'h-14',
          error ? 'border-[#B42318]' : focused ? 'border-ink' : 'border-[#E0DCD6]',
          className,
        )}
      >
        {icon ? <Ionicons name={icon} size={20} color={colors.subtle} /> : null}
        {prefix ? (
          <View className="flex-row items-center gap-2">
            <RNText className="font-medium text-base text-ink tabular-nums">{prefix}</RNText>
            <View className="h-5 w-px bg-line" />
          </View>
        ) : null}
        <TextInput
          ref={ref}
          placeholderTextColor="#8A8A8A"
          multiline={multiline}
          onFocus={(e) => {
            setFocused(true);
            onFocus?.(e);
          }}
          onBlur={(e) => {
            setFocused(false);
            onBlur?.(e);
          }}
          className={cx(
            'flex-1 font-normal text-base text-ink',
            multiline ? 'min-h-16' : 'h-full',
            inputClassName,
          )}
          style={[
            multiline ? { textAlignVertical: 'top' } : null,
            Platform.OS === 'web' ? ({ outlineStyle: 'none' } as object) : null,
          ]}
          {...props}
        />
        {right}
      </View>
      {error ? (
        <RNText className="mt-1.5 font-normal text-xs text-[#B42318]">{error}</RNText>
      ) : hint ? (
        <RNText className="mt-1.5 font-normal text-xs text-[#737373]">{hint}</RNText>
      ) : null}
    </View>
  );
});

/* ───────────────────────── Containers ───────────────────────── */

const cardVariants = cva('rounded-2xl', {
  variants: {
    variant: {
      /** F-820: a white surface on the canvas — no outline, no shadow */
      elevated: 'bg-white p-4',
      outline: 'border border-line bg-white p-4',
      tinted: 'bg-raised p-4',
      flat: 'bg-white p-4',
      /** F-818 frosted card (`Glass`) — KPI tiles and chrome only, not lists/forms */
      glass: 'p-4',
    },
  },
  defaultVariants: { variant: 'elevated' },
});
export function Card({
  className,
  variant,
  onPress,
  style,
  children,
  accessibilityLabel,
  ...props
}: ViewProps & VariantProps<typeof cardVariants> & { className?: string; onPress?: () => void }) {
  const s: StyleProp<ViewStyle> = [variant === 'elevated' || !variant ? shadow.sm : null, style];
  if (variant === 'glass') {
    const body = (
      <Glass
        className={cx(cardVariants({ variant }), className)}
        style={style}
        accessibilityLabel={onPress ? undefined : accessibilityLabel}
        {...(onPress ? {} : props)}
      >
        {children}
      </Glass>
    );
    return onPress ? (
      <PressableScale
        onPress={onPress}
        accessibilityLabel={accessibilityLabel}
        className="rounded-xl"
        scaleTo={0.985}
      >
        {body}
      </PressableScale>
    ) : (
      body
    );
  }
  if (onPress) {
    return (
      <PressableScale
        onPress={onPress}
        accessibilityLabel={accessibilityLabel}
        className={cx(cardVariants({ variant }), className)}
        style={s}
        scaleTo={0.985}
      >
        {children}
      </PressableScale>
    );
  }
  return (
    <View
      className={cx(cardVariants({ variant }), className)}
      style={s}
      accessibilityLabel={accessibilityLabel}
      {...props}
    >
      {children}
    </View>
  );
}

export type BadgeVariant = Tone;
export function Badge({
  label,
  variant = 'default',
  icon,
  dot,
  solid,
  size = 'md',
}: {
  label: string;
  variant?: BadgeVariant | null;
  icon?: IconName;
  dot?: boolean;
  solid?: boolean;
  size?: 'sm' | 'md';
}) {
  const t = toneColors[variant ?? 'default'];
  return (
    <View
      className={cx(
        'flex-row items-center gap-1.5 self-start rounded-full',
        size === 'sm' ? 'px-2 py-0.5' : 'px-2.5 py-1',
      )}
      style={{ backgroundColor: solid ? t.fg : t.bg }}
    >
      {dot ? (
        <View
          className="h-1.5 w-1.5 rounded-full"
          style={{ backgroundColor: solid ? '#fff' : t.fg }}
        />
      ) : null}
      {icon ? <Ionicons name={icon} size={12} color={solid ? '#fff' : t.fg} /> : null}
      <RNText className="font-medium text-xs" style={{ color: solid ? '#fff' : t.fg }}>
        {label}
      </RNText>
    </View>
  );
}

export function Chip({
  label,
  active,
  onPress,
  icon,
  count,
}: {
  label: string;
  active: boolean;
  onPress: () => void;
  icon?: IconName;
  count?: number;
}) {
  return (
    <PressableScale
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      onPress={onPress}
      className={cx(
        'h-10 flex-row items-center gap-1.5 rounded-full px-4',
        active ? 'bg-ink' : 'bg-white',
      )}
    >
      {icon ? <Ionicons name={icon} size={16} color={active ? '#fff' : colors.subtle} /> : null}
      <RNText className={cx('font-medium text-sm', active ? 'text-white' : 'text-[#525252]')}>
        {label}
      </RNText>
      {count !== undefined ? (
        <View className={cx('min-w-5 items-center px-1')}>
          <RNText
            className={cx(
              'font-normal text-xs tabular-nums',
              active ? 'text-white/70' : 'text-[#737373]',
            )}
          >
            {count}
          </RNText>
        </View>
      ) : null}
    </PressableScale>
  );
}

/** Segmented control (animated pill). */
export function Segmented<K extends string>({
  options,
  value,
  onChange,
  dark,
}: {
  options: { key: K; label: string; count?: number }[];
  value: K;
  onChange: (k: K) => void;
  dark?: boolean;
}) {
  return (
    <View
      accessibilityRole="tablist"
      className={cx('flex-row rounded-lg p-1', dark ? 'bg-white/10' : 'bg-[#E9E6E1]')}
    >
      {options.map((o) => {
        const active = o.key === value;
        return (
          <Pressable
            key={o.key}
            accessibilityRole="tab"
            accessibilityState={{ selected: active }}
            onPress={() => onChange(o.key)}
            className="h-11 flex-1 items-center justify-center rounded-md"
          >
            {active ? (
              <View
                style={[
                  StyleSheet.absoluteFill,
                  { borderRadius: 10, backgroundColor: '#fff' },
                  shadow.sm,
                ]}
              />
            ) : null}
            <View className="flex-row items-center gap-1.5">
              <RNText
                className={cx(
                  'font-medium text-sm',
                  active ? 'text-ink' : dark ? 'text-white/80' : 'text-[#525252]',
                )}
              >
                {o.label}
              </RNText>
              {o.count ? (
                <RNText
                  className={cx(
                    'font-normal text-xs tabular-nums',
                    active ? 'text-gold' : dark ? 'text-white/70' : 'text-[#737373]',
                  )}
                >
                  {o.count}
                </RNText>
              ) : null}
            </View>
          </Pressable>
        );
      })}
    </View>
  );
}

export function Avatar({
  name,
  size = 44,
  light,
}: {
  name: string;
  size?: number;
  light?: boolean;
}) {
  const initials =
    name
      .split(/\s+/)
      .map((p) => p.replace(/^[^\p{L}\p{N}]+/u, '')) // "(device agent)" → "device", not "("
      .filter(Boolean)
      .slice(0, 2)
      .map((p) => p[0]?.toUpperCase())
      .join('') || '•';
  return (
    <View
      className="items-center justify-center rounded-full"
      style={[
        { width: size, height: size },
        light
          ? {
              backgroundColor: 'rgba(255,255,255,0.12)',
              borderWidth: 1,
              borderColor: 'rgba(255,255,255,0.24)',
            }
          : { backgroundColor: '#EAE4DC', borderWidth: 1, borderColor: 'rgba(28, 25, 23, 0.06)' },
      ]}
    >
      <RNText
        className={cx('font-medium', light ? 'text-white' : 'text-[#525252]')}
        style={{ fontSize: Math.round(size * 0.36) }}
      >
        {initials}
      </RNText>
    </View>
  );
}

export function IconCircle({
  icon,
  tone = 'default',
  size = 44,
  solid,
}: {
  icon: IconName;
  tone?: Tone | 'gold';
  size?: number;
  solid?: boolean;
}) {
  const t = tone === 'gold' ? { fg: colors.gold, bg: colors.goldSoft } : toneColors[tone];
  return (
    <View
      className="items-center justify-center rounded-lg"
      style={{ width: size, height: size, backgroundColor: solid ? t.fg : t.bg }}
    >
      <Ionicons name={icon} size={size >= 40 ? 18 : 16} color={solid ? '#fff' : t.fg} />
    </View>
  );
}

export function ProgressBar({
  value,
  tone = 'default',
  light,
  height = 6,
}: {
  value: number;
  tone?: Tone | 'gold';
  light?: boolean;
  height?: number;
}) {
  const pct = Math.max(0, Math.min(1, value));
  const w = useSharedValue(0);
  useEffect(() => {
    w.set(withTiming(pct, { duration: 400, easing: EASE }));
  }, [pct, w]);
  const anim = useAnimatedStyle(() => ({ width: `${w.get() * 100}%` }));
  const fill =
    tone === 'gold'
      ? colors.orange
      : tone === 'success'
        ? colors.success
        : light
          ? '#FFFFFF'
          : colors.ink;
  return (
    <View
      accessibilityRole="progressbar"
      accessibilityValue={{ min: 0, max: 100, now: Math.round(pct * 100) }}
      className={cx('w-full overflow-hidden rounded-full', light ? 'bg-white/20' : 'bg-[#EBEBEB]')}
      style={{ height }}
    >
      <Animated.View style={[{ height: '100%', borderRadius: 999, backgroundColor: fill }, anim]} />
    </View>
  );
}

export function Divider({ className }: { className?: string }) {
  return <View className={cx('h-px bg-line', className)} />;
}

export function Skeleton({
  className,
  style,
}: {
  className?: string;
  style?: StyleProp<ViewStyle>;
}) {
  // static placeholder — no looping shimmer
  return (
    <View className={cx('overflow-hidden rounded-md bg-[#EDEDEE]', className)} style={style} />
  );
}

/** Placeholder list while the first page loads. */
export function SkeletonList({ rows = 4, className }: { rows?: number; className?: string }) {
  return (
    <View accessibilityLabel="Loading" className={cx('gap-3', className)}>
      {Array.from({ length: rows }, (_, i) => (
        <View key={i} className="flex-row items-center gap-3 rounded-2xl bg-white p-4">
          <Skeleton className="h-10 w-10 rounded-lg" />
          <View className="flex-1 gap-2">
            <Skeleton className="h-3.5 w-2/3" />
            <Skeleton className="h-3 w-1/2" />
          </View>
        </View>
      ))}
    </View>
  );
}

export function KeyValue({
  label,
  value,
  mono,
  last,
}: {
  label: string;
  value: ReactNode;
  mono?: boolean;
  last?: boolean;
}) {
  return (
    <View
      className={cx(
        'flex-row items-start justify-between gap-4 py-2.5',
        !last && 'border-b border-line',
      )}
    >
      <RNText className="font-normal text-sm text-[#525252]">{label}</RNText>
      {typeof value === 'string' || typeof value === 'number' ? (
        <RNText
          selectable
          className={cx(
            'flex-1 text-right font-medium text-md text-ink tabular-nums',
            mono && 'font-normal',
          )}
        >
          {value}
        </RNText>
      ) : (
        <View className="flex-1 items-end">{value}</View>
      )}
    </View>
  );
}

const CALLOUT: Record<
  'info' | 'warning' | 'danger' | 'success' | 'neutral',
  { icon: IconName; tone: Tone }
> = {
  info: { icon: 'information-circle-outline', tone: 'info' },
  warning: { icon: 'warning-outline', tone: 'warning' },
  danger: { icon: 'alert-circle-outline', tone: 'destructive' },
  success: { icon: 'checkmark-circle-outline', tone: 'success' },
  neutral: { icon: 'shield-checkmark-outline', tone: 'secondary' },
};
export function Callout({
  kind = 'info',
  title,
  children,
  icon,
}: PropsWithChildren<{ kind?: keyof typeof CALLOUT; title?: string; icon?: IconName }>) {
  const c = CALLOUT[kind];
  const t = toneColors[c.tone];
  return (
    <View className="flex-row gap-2.5 rounded-xl p-3" style={{ backgroundColor: t.bg }}>
      <Ionicons name={icon ?? c.icon} size={18} color={t.fg} style={{ marginTop: 1 }} />
      <View className="flex-1 gap-0.5">
        {title ? (
          <RNText className="font-medium text-md" style={{ color: t.fg }}>
            {title}
          </RNText>
        ) : null}
        {/* text with a value in it arrives as several strings, so look at every part */}
        {Children.toArray(children).every((c) => typeof c !== 'object') ? (
          <RNText className="font-normal text-sm text-[#525252]">{children}</RNText>
        ) : (
          children
        )}
      </View>
    </View>
  );
}

export function SectionHeader({
  title,
  action,
  onAction,
  className,
  light,
}: {
  title: string;
  action?: string;
  onAction?: () => void;
  className?: string;
  light?: boolean;
}) {
  return (
    <View className={cx('flex-row items-center justify-between', className)}>
      <RNText
        accessibilityRole="header"
        className={cx('font-medium text-lg', light ? 'text-white' : 'text-ink')}
      >
        {title}
      </RNText>
      {action && onAction ? (
        <Pressable
          accessibilityRole="button"
          onPress={onAction}
          hitSlop={10}
          className="flex-row items-center gap-0.5"
        >
          <RNText className="font-medium text-sm text-gold">{action}</RNText>
          <Ionicons name="chevron-forward" size={16} color={colors.gold} />
        </Pressable>
      ) : null}
    </View>
  );
}

export function ListItem({
  icon,
  iconTone = 'default',
  leading,
  title,
  subtitle,
  right,
  onPress,
  chevron = !!onPress,
  last,
  destructive,
}: {
  icon?: IconName;
  iconTone?: Tone | 'gold';
  leading?: ReactNode;
  title: string;
  subtitle?: string | null;
  right?: ReactNode;
  onPress?: () => void;
  chevron?: boolean;
  last?: boolean;
  destructive?: boolean;
}) {
  const body = (
    <View
      className={cx('min-h-14 flex-row items-center gap-3 py-3', !last && 'border-b border-line')}
    >
      {leading ??
        (icon ? (
          <IconCircle icon={icon} tone={destructive ? 'destructive' : iconTone} size={36} />
        ) : null)}
      <View className="flex-1">
        <RNText
          numberOfLines={1}
          className={cx('font-medium text-base', destructive ? 'text-[#B42318]' : 'text-ink')}
        >
          {title}
        </RNText>
        {subtitle ? (
          <RNText numberOfLines={2} className="mt-0.5 font-normal text-sm text-[#525252]">
            {subtitle}
          </RNText>
        ) : null}
      </View>
      {right}
      {chevron ? <Ionicons name="chevron-forward" size={16} color={colors.subtle} /> : null}
    </View>
  );
  if (!onPress) return body;
  return (
    <PressableScale onPress={onPress} scaleTo={0.985} accessibilityLabel={title}>
      {body}
    </PressableScale>
  );
}

export function EmptyState({
  icon = 'file-tray-outline',
  title,
  body,
  action,
  onAction,
  compact,
}: {
  icon?: IconName;
  title: string;
  body?: string;
  action?: string;
  onAction?: () => void;
  compact?: boolean;
}) {
  return (
    <Animated.View entering={FadeIn.duration(200).easing(EASE)}>
      <View className={cx('items-center rounded-2xl bg-white px-6', compact ? 'py-6' : 'py-10')}>
        <View className="mb-3 h-10 w-10 items-center justify-center rounded-lg bg-raised">
          <Ionicons name={icon} size={18} color={colors.subtle} />
        </View>
        <RNText className="text-center font-medium text-base text-ink">{title}</RNText>
        {body ? (
          <RNText className="mt-1 text-center font-normal text-sm text-[#525252]">{body}</RNText>
        ) : null}
        {action && onAction ? (
          <Button
            title={action}
            size="sm"
            variant="secondary"
            className="mt-4"
            onPress={onAction}
          />
        ) : null}
      </View>
    </Animated.View>
  );
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <View accessibilityRole="alert" className="items-center rounded-2xl bg-white px-6 py-8">
      <IconCircle icon="cloud-offline-outline" tone="destructive" size={40} />
      <RNText className="mt-3 text-center font-medium text-base text-ink">
        Something went wrong
      </RNText>
      <RNText className="mt-1 text-center font-normal text-sm text-[#525252]">{message}</RNText>
      {onRetry ? (
        <Button
          title="Try again"
          icon="refresh"
          size="sm"
          variant="outline"
          className="mt-4"
          onPress={onRetry}
        />
      ) : null}
    </View>
  );
}

/** F-828: related figures (`StatTile` / `MetricTile`) share one card, two per line, divided by hairlines. */
export function FigureGrid({ children }: PropsWithChildren) {
  return (
    <View className="flex-row flex-wrap overflow-hidden rounded-2xl bg-white" style={shadow.sm}>
      {Children.toArray(children).map((child, i) => (
        <View
          key={i}
          className={cx(
            'w-1/2',
            i % 2 === 1 && 'border-l border-line',
            i > 1 && 'border-t border-line',
          )}
        >
          {child}
        </View>
      ))}
    </View>
  );
}

/** One figure inside a `FigureGrid`: label, value, hint. `tone="gold"` marks the one key figure on a screen. */
export function StatTile({
  label,
  value,
  tone = 'default',
  hint,
}: {
  label: string;
  value: string;
  tone?: Tone | 'gold';
  hint?: string;
}) {
  return (
    <View className="px-4 py-3.5">
      <RNText numberOfLines={1} className="font-normal text-sm text-[#525252]">
        {label}
      </RNText>
      <RNText
        numberOfLines={1}
        adjustsFontSizeToFit
        className={cx(
          'mt-1 font-medium text-xl tabular-nums',
          tone === 'gold' ? 'text-gold' : 'text-ink',
        )}
      >
        {value}
      </RNText>
      {hint ? (
        <RNText numberOfLines={1} className="mt-0.5 font-normal text-xs text-[#737373]">
          {hint}
        </RNText>
      ) : null}
    </View>
  );
}

/* ───────────────────────── Layout ───────────────────────── */

/**
 * Safe-area aware screen on the soft canvas. `inset="none"` when a HeroHeader draws under the status bar.
 * `scroll` wraps children in a ScrollView (with pull-to-refresh when `onRefresh` is given); `footer` stays pinned.
 */
export function Screen({
  children,
  className,
  inset = 'top',
  statusBar = 'dark',
  scroll,
  refreshing,
  onRefresh,
  contentClassName,
  header,
  footer,
  padded = true,
}: PropsWithChildren<{
  className?: string;
  inset?: 'top' | 'none';
  statusBar?: 'dark' | 'light';
  scroll?: boolean;
  refreshing?: boolean;
  onRefresh?: () => void;
  contentClassName?: string;
  header?: ReactNode;
  footer?: ReactNode;
  padded?: boolean;
}>) {
  const insets = useSafeAreaInsets();
  useFocusEffect(
    useCallback(() => {
      setStatusBarStyle(statusBar, true);
    }, [statusBar]),
  );
  return (
    <GlassScope style={{ paddingTop: inset === 'top' ? insets.top : 0 }}>
      {/* F-818: Android draws edge-to-edge (SDK 57 / Android 15+), so the window no longer shrinks for the keyboard —
          lift the content and the pinned footer above it instead. */}
      <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
        {header}
        {scroll ? (
          <ScrollView
            className="flex-1"
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
            refreshControl={
              onRefresh ? (
                <RefreshControl
                  refreshing={!!refreshing}
                  onRefresh={onRefresh}
                  tintColor={colors.brand}
                  colors={[colors.brand]}
                />
              ) : undefined
            }
            contentContainerClassName={cx(
              padded && 'px-4',
              'gap-4 pb-10',
              !/\bpt-/.test(contentClassName ?? '') && 'pt-2',
              contentClassName,
            )}
          >
            {children}
          </ScrollView>
        ) : (
          <View
            className={cx(
              'flex-1',
              padded && 'px-4',
              !/\bpt-/.test(className ?? '') && 'pt-2',
              className,
            )}
          >
            {children}
          </View>
        )}
        {footer}
      </KeyboardAvoidingView>
      {/* F-820: with `inset="none"` the header scrolls with the page — keep scrolled content out of the status bar */}
      {inset === 'none' ? (
        <View
          pointerEvents="none"
          className="absolute left-0 right-0 top-0 bg-canvas"
          style={{ height: insets.top }}
        />
      ) : null}
    </GlassScope>
  );
}

/** Top bar with back button, title and actions — replaces in-content "← Back" buttons. */
export function AppBar({
  title,
  subtitle,
  back = true,
  onBack,
  right,
  light,
  large,
}: {
  title?: string;
  subtitle?: string;
  back?: boolean;
  onBack?: () => void;
  right?: ReactNode;
  light?: boolean;
  large?: boolean;
}) {
  return (
    <View className="px-4 pb-2 pt-1">
      {back || right || !large ? (
        <View className="min-h-12 flex-row items-center gap-3">
          {back ? (
            <IconButton
              icon="chevron-back"
              label="Back"
              tone={light ? 'light' : 'plain'}
              onPress={
                onBack ??
                (() => (router.canGoBack() ? router.back() : router.replace('/' as never)))
              }
            />
          ) : null}
          {!large ? (
            <View className="flex-1">
              {title ? (
                <RNText
                  accessibilityRole="header"
                  numberOfLines={1}
                  className={cx('font-medium text-lg', light ? 'text-white' : 'text-ink')}
                >
                  {title}
                </RNText>
              ) : null}
              {subtitle ? (
                <RNText
                  numberOfLines={1}
                  className={cx('font-normal text-xs', light ? 'text-white/70' : 'text-[#737373]')}
                >
                  {subtitle}
                </RNText>
              ) : null}
            </View>
          ) : (
            <View className="flex-1" />
          )}
          {right ? <View className="flex-row items-center gap-2">{right}</View> : null}
        </View>
      ) : null}
      {/* Top-level tab screens (no back arrow): one compact row — title, then a quiet count/meta on the right. */}
      {large && title ? (
        <View className="min-h-12 flex-row items-center gap-3">
          <RNText
            accessibilityRole="header"
            numberOfLines={1}
            className={cx('flex-1 font-medium text-xl', light ? 'text-white' : 'text-ink')}
          >
            {title}
          </RNText>
          {subtitle ? (
            <RNText
              numberOfLines={1}
              className={cx('font-normal text-sm', light ? 'text-white/70' : 'text-[#737373]')}
            >
              {subtitle}
            </RNText>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

/**
 * Page header for home-style screens. Unslop pass: the charcoal → orange gradient with orbs is gone — it is the page
 * canvas with a hairline under it, and children use the normal text roles (ink / secondary / muted). It still draws
 * under the status bar (`Screen inset="none"`). `colors` / `rounded` are accepted for older call sites and ignored.
 */
export function HeroHeader({
  children,
  className,
  colors: stops,
  rounded,
  style,
}: PropsWithChildren<{
  className?: string;
  colors?: readonly string[];
  rounded?: boolean;
  style?: StyleProp<ViewStyle>;
}>) {
  void stops;
  void rounded;
  const insets = useSafeAreaInsets();
  return (
    <View className="bg-canvas" style={[{ paddingTop: insets.top + 8 }, style]}>
      <View className={cx('px-4', !/\bpb-/.test(className ?? '') && 'pb-5', className)}>
        {children}
      </View>
    </View>
  );
}

/**
 * F-820: the one dark "ink" card on a home screen — the figure that matters for that role, white on near-black.
 * One per screen; everything else stays quiet. Text inside uses `text-white` / `text-white/70`.
 */
export function HeroCard({ children, className }: PropsWithChildren<{ className?: string }>) {
  return <View className={cx('rounded-3xl bg-ink p-5', className)}>{children}</View>;
}

/** Pinned bottom action area with safe-area padding. */
export function StickyFooter({ children, className }: PropsWithChildren<{ className?: string }>) {
  const insets = useSafeAreaInsets();
  return (
    <Glass
      strong
      className={cx('gap-2 px-4 pt-3', className)}
      style={[
        { paddingBottom: Math.max(insets.bottom, 12) + 4 },
        { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
      ]}
    >
      {children}
    </Glass>
  );
}

/** Modal bottom sheet with backdrop, grabber and title. */
export function BottomSheet({
  open,
  onClose,
  title,
  children,
  footer,
}: PropsWithChildren<{ open: boolean; onClose: () => void; title?: string; footer?: ReactNode }>) {
  const insets = useSafeAreaInsets();
  return (
    <Modal
      visible={open}
      transparent
      animationType="none"
      statusBarTranslucent
      onRequestClose={onClose}
    >
      <KeyboardAvoidingView behavior="padding" style={{ flex: 1, justifyContent: 'flex-end' }}>
        <Animated.View
          entering={FadeIn.duration(200)}
          exiting={FadeOut.duration(150)}
          style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(0, 0, 0, 0.4)' }]}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Close"
            className="flex-1"
            onPress={onClose}
          />
        </Animated.View>
        <Animated.View
          entering={SlideInDown.duration(320).easing(EASE)}
          exiting={SlideOutDown.duration(200).easing(EASE)}
          style={{
            maxHeight: '88%',
            overflow: 'hidden',
            borderTopLeftRadius: 20,
            borderTopRightRadius: 20,
            paddingBottom: Math.max(insets.bottom, 12),
          }}
        >
          {/* F-818 frosted sheet: blur of what is behind + warm-white tint */}
          <Glass
            strong
            intensity={70}
            className="rounded-t-[20px]"
            style={StyleSheet.absoluteFill}
          />
          <View className="items-center pb-1 pt-3">
            <View className="h-1 w-9 rounded-full bg-[#DDD6CC]" />
          </View>
          {title ? (
            <View className="flex-row items-center justify-between px-5 pb-2 pt-1">
              <RNText accessibilityRole="header" className="font-medium text-lg text-ink">
                {title}
              </RNText>
              <IconButton icon="close" label="Close" size={36} onPress={onClose} />
            </View>
          ) : null}
          <ScrollView
            contentContainerClassName="gap-4 px-5 pb-4 pt-1"
            keyboardShouldPersistTaps="handled"
          >
            {children}
          </ScrollView>
          {footer ? (
            <View className="flex-row gap-3 border-t border-line px-5 pt-3">{footer}</View>
          ) : null}
        </Animated.View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

/** Numbered progress stepper for multi-step forms. */
export function Stepper({ steps, current }: { steps: string[]; current: number }) {
  return (
    <View className="gap-2">
      <View className="flex-row items-center gap-1.5">
        {steps.map((s, i) => (
          <View key={s} className="h-1 flex-1 overflow-hidden rounded-full bg-[#EBEBEB]">
            {i <= current ? (
              <View
                className="h-full w-full rounded-full"
                style={{ backgroundColor: i < current ? colors.ink : colors.orange }}
              />
            ) : null}
          </View>
        ))}
      </View>
      {/* the step's own card carries its name; repeating it here only added a third copy */}
      <RNText
        accessibilityLabel={`Step ${Math.min(current + 1, steps.length)} of ${steps.length}: ${steps[current] ?? ''}`}
        className="font-medium text-xs text-ink tabular-nums"
      >
        Step {Math.min(current + 1, steps.length)} of {steps.length}
      </RNText>
    </View>
  );
}

/** Radio / checkbox row used by forms and assessments. */
export function ChoiceRow({
  label,
  selected,
  onPress,
  multi,
  sub,
  disabled,
}: {
  label: string;
  selected: boolean;
  onPress: () => void;
  multi?: boolean;
  sub?: string;
  disabled?: boolean;
}) {
  return (
    <PressableScale
      accessibilityRole={multi ? 'checkbox' : 'radio'}
      accessibilityState={{ checked: selected, disabled }}
      disabled={disabled}
      onPress={onPress}
      scaleTo={0.985}
      className={cx(
        'min-h-14 flex-row items-center gap-3 rounded-lg border-[1.5px] px-4 py-3',
        selected ? 'border-ink bg-white' : 'border-raised bg-raised',
        disabled && 'opacity-50',
      )}
    >
      <Ionicons
        name={
          multi
            ? selected
              ? 'checkbox'
              : 'square-outline'
            : selected
              ? 'radio-button-on'
              : 'radio-button-off'
        }
        size={22}
        color={selected ? colors.gold : colors.subtle}
      />
      <View className="flex-1">
        <RNText className={cx('font-normal text-base text-ink', selected && 'font-medium')}>
          {label}
        </RNText>
        {sub ? <RNText className="font-normal text-xs text-[#737373]">{sub}</RNText> : null}
      </View>
    </PressableScale>
  );
}
