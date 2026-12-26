/**
 * AeroSense — Hava kalitesi ve ortam izleme
 *
 * @format
 */

import notifee, { AndroidImportance } from '@notifee/react-native';
import React, {
  createContext,
  memo,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  Alert,
  Animated,
  FlatList,
  PermissionsAndroid,
  Platform,
  Pressable,
  ScrollView,
  Share,
  StatusBar,
  StyleSheet,
  Switch,
  Text,
  Vibration,
  View,
} from 'react-native';
import RNBluetoothClassic, {
  BluetoothDevice,
  BluetoothDeviceEvent,
  BluetoothDeviceReadEvent,
  BluetoothEventSubscription,
} from 'react-native-bluetooth-classic';
import {
  SafeAreaProvider,
  useSafeAreaInsets,
} from 'react-native-safe-area-context';

type MonitorMode = 'car' | 'home';
type AirQualityLevel = 'safe' | 'medium' | 'danger';
type TabKey = 'panel' | 'history' | 'device' | 'guide';
type TrendMetric = 'ppm' | 'temperature' | 'humidity';
type HistoryFilter = 'all' | 'alerts';
type ThemeName = 'dark' | 'light';

type ThemePalette = {
  name: ThemeName;
  background: string;
  card: string;
  cardAlt: string;
  cardBorder: string;
  text: string;
  muted: string;
  temperature: string;
  humidity: string;
  ppm: string;
  safe: string;
  medium: string;
  danger: string;
  connected: string;
  idle: string;
  button: string;
  buttonText: string;
  tabBar: string;
  tabActive: string;
  track: string;
  terminalBg: string;
  terminalBorder: string;
  terminalText: string;
  alarmSafeBg: string;
  alarmSafeBorder: string;
  alarmMediumBg: string;
  alarmMediumBorder: string;
  alarmDangerBg: string;
  alarmDangerBorder: string;
  accentSoft: string;
  accentBorder: string;
};

type SensorReading = {
  id: string;
  timestamp: Date;
  temperature: number;
  humidity: number;
  ppm: number;
  level: AirQualityLevel;
  threshold: number;
};

type SerialPacket = {
  id: string;
  line: string;
};

type SessionMetric = {
  min: number;
  max: number;
  sum: number;
  count: number;
};

type SessionStats = {
  temperature: SessionMetric;
  humidity: SessionMetric;
  ppm: SessionMetric;
};

const DARK_THEME: ThemePalette = {
  name: 'dark',
  background: '#0B1120',
  card: '#111827',
  cardAlt: '#0F172A',
  cardBorder: '#1F2937',
  text: '#F8FAFC',
  muted: '#94A3B8',
  temperature: '#FB923C',
  humidity: '#38BDF8',
  ppm: '#A78BFA',
  safe: '#10B981',
  medium: '#F59E0B',
  danger: '#EF4444',
  connected: '#22C55E',
  idle: '#64748B',
  button: '#2563EB',
  buttonText: '#FFFFFF',
  tabBar: '#0A1220',
  tabActive: '#1E293B',
  track: '#1F2937',
  terminalBg: '#020617',
  terminalBorder: '#1F2937',
  terminalText: '#86EFAC',
  alarmSafeBg: '#0C1F1A',
  alarmSafeBorder: '#145C45',
  alarmMediumBg: '#241C0C',
  alarmMediumBorder: '#8A5A12',
  alarmDangerBg: '#3B1212',
  alarmDangerBorder: '#DC2626',
  accentSoft: '#172554',
  accentBorder: '#60A5FA',
};

const LIGHT_THEME: ThemePalette = {
  name: 'light',
  background: '#F3F4F6',
  card: '#FFFFFF',
  cardAlt: '#F8FAFC',
  cardBorder: '#E5E7EB',
  text: '#0F172A',
  muted: '#64748B',
  temperature: '#EA580C',
  humidity: '#0284C7',
  ppm: '#7C3AED',
  safe: '#059669',
  medium: '#D97706',
  danger: '#DC2626',
  connected: '#16A34A',
  idle: '#94A3B8',
  button: '#1D4ED8',
  buttonText: '#FFFFFF',
  tabBar: '#FFFFFF',
  tabActive: '#E0E7FF',
  track: '#E5E7EB',
  terminalBg: '#0F172A',
  terminalBorder: '#1E293B',
  terminalText: '#86EFAC',
  alarmSafeBg: '#ECFDF5',
  alarmSafeBorder: '#6EE7B7',
  alarmMediumBg: '#FFFBEB',
  alarmMediumBorder: '#FCD34D',
  alarmDangerBg: '#FEF2F2',
  alarmDangerBorder: '#FCA5A5',
  accentSoft: '#DBEAFE',
  accentBorder: '#3B82F6',
};

const ThemeContext = createContext<ThemePalette>(DARK_THEME);

function useTheme(): ThemePalette {
  return useContext(ThemeContext);
}

const ACCENT = {
  safe: '#10B981',
  medium: '#F59E0B',
  danger: '#EF4444',
  risky: '#FB923C',
};

const DEFAULT_THRESHOLDS: Record<MonitorMode, number> = {
  car: 150,
  home: 250,
};

const MODE_LABELS: Record<MonitorMode, string> = {
  car: 'Araç İçi Modu',
  home: 'Ev Modu',
};

const THRESHOLD_MIN = 50;
const THRESHOLD_MAX = 500;
const THRESHOLD_STEP = 10;
const MEDIUM_PPM_FLOOR = 100;
const HISTORY_LIMIT = 50;
const TREND_LIMIT = 24;
const SERIAL_LIMIT = 15;
const MUTE_DURATION_MS = 60_000;
const GAS_ALERT_CHANNEL_ID = 'gas-alert';
const GAS_ALERT_NOTIFICATION_ID = 'gas-alert-notification';
const INITIAL_TEMPERATURE = 24.5;
const INITIAL_HUMIDITY = 48;
const INITIAL_PPM = 75;
const CHART_PLOT_HEIGHT = 156;
const SERIAL_BUFFER_MAX = 256;
const LEFTOVER_FLUSH_MS = 80;
const STALE_AFTER_MS = 8_000;
const SENSOR_WARMUP_MS = 20_000;
const AUTO_RECONNECT_DELAY_MS = 1_800;
const TEMP_JUMP_LIMIT = 12;
const HUMIDITY_JUMP_LIMIT = 35;
const SENSOR_LIMITS = {
  temperature: { min: -10, max: 60 },
  humidity: { min: 0, max: 100 },
  ppm: { min: 0, max: 10_000 },
} as const;

type ParsedSensorPacket =
  | {
      ok: true;
      temperature: number;
      humidity: number;
      ppm: number;
    }
  | {
      ok: false;
      reason: string;
    };

const TABS: { key: TabKey; label: string; hint: string }[] = [
  { key: 'panel', label: 'Panel', hint: 'İzleme' },
  { key: 'history', label: 'Geçmiş', hint: 'Kayıtlar' },
  { key: 'device', label: 'Cihaz', hint: 'HC-05' },
  { key: 'guide', label: 'Rehber', hint: 'Bilgi' },
];

const PPM_GUIDE = [
  {
    range: '0 – 150',
    label: 'İyi',
    detail: 'Temiz / kabul edilebilir iç ortam havası',
    color: ACCENT.safe,
  },
  {
    range: '151 – 250',
    label: 'Orta',
    detail: 'Havalandırma önerilir',
    color: ACCENT.medium,
  },
  {
    range: '251 – 400',
    label: 'Riskli',
    detail: 'Hassas kişiler etkilenebilir',
    color: ACCENT.risky,
  },
  {
    range: '400+',
    label: 'Tehlikeli',
    detail: 'Ortamı derhal havalandırın',
    color: ACCENT.danger,
  },
];

const QUICK_TIPS = [
  'HC-05 eşleştirme PIN kodu genellikle 1234 veya 0000’dır.',
  'MQ-135 sensörünün kararlı ölçüm vermesi için yaklaşık 20 saniye ısınmasını bekleyin.',
  'Sağlıklı ölçüm için sensöre doğrudan üflemeyin; ortam havasını doğal akışında bırakın.',
  'HC-05’i önce telefon Bluetooth ayarlarından eşleştirin, ardından Cihaz sekmesinden bağlanın.',
  'Araç içi ve ev eşiklerini Cihaz sekmesinden 10 PPM adımlarla güncelleyebilirsiniz.',
  'Bağlantı koparsa üstteki uyarıdan veya Cihaz sekmesinden son HC-05 cihazına yeniden bağlanın.',
  'Paket 8 saniyeden uzun süre gelmezse değerler bayat kabul edilir; LCD ve seri logu kontrol edin.',
];

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

function niceScaleMax(value: number): number {
  if (value <= 0) {
    return 1;
  }
  const padded = value * 1.08;
  const magnitude = 10 ** Math.floor(Math.log10(padded));
  const normalized = padded / magnitude;
  const nice =
    normalized <= 1
      ? 1
      : normalized <= 2
      ? 2
      : normalized <= 2.5
      ? 2.5
      : normalized <= 5
      ? 5
      : 10;
  return nice * magnitude;
}

function getAirQualityLevel(ppm: number, threshold: number): AirQualityLevel {
  if (ppm > threshold) {
    return 'danger';
  }
  const mediumFloor = Math.min(MEDIUM_PPM_FLOOR, threshold * 0.7);
  if (ppm > mediumFloor) {
    return 'medium';
  }
  return 'safe';
}

function getAirQualityMeta(level: AirQualityLevel): {
  label: string;
  shortLabel: string;
  color: string;
} {
  if (level === 'danger') {
    return { label: 'TEHLİKELİ', shortLabel: 'Tehlike', color: ACCENT.danger };
  }
  if (level === 'medium') {
    return { label: 'ORTA', shortLabel: 'Orta', color: ACCENT.medium };
  }
  return { label: 'İYİ', shortLabel: 'İyi', color: ACCENT.safe };
}

function parseFiniteNumber(raw: string): number | null {
  if (!raw) {
    return null;
  }
  const value = Number.parseFloat(raw);
  return Number.isFinite(value) ? value : null;
}

function parseSensorLine(raw: string): ParsedSensorPacket | null {
  const line = raw.replace(/\0/g, '').trim();
  if (!line) {
    return null;
  }

  const parts = line.split(',').map(part => part.trim());
  if (parts.length < 3) {
    return { ok: false, reason: 'Eksik alan' };
  }

  const temperature = parseFiniteNumber(parts[0]);
  const humidity = parseFiniteNumber(parts[1]);
  const ppm = parseFiniteNumber(parts[2]);

  if (temperature === null || humidity === null || ppm === null) {
    return { ok: false, reason: 'Sayı değil' };
  }

  if (
    temperature < SENSOR_LIMITS.temperature.min ||
    temperature > SENSOR_LIMITS.temperature.max ||
    humidity < SENSOR_LIMITS.humidity.min ||
    humidity > SENSOR_LIMITS.humidity.max ||
    ppm < SENSOR_LIMITS.ppm.min ||
    ppm > SENSOR_LIMITS.ppm.max
  ) {
    return { ok: false, reason: 'Aralık dışı' };
  }

  return { ok: true, temperature, humidity, ppm };
}

function isImplausibleJump(
  previous: { temperature: number; humidity: number },
  nextTemperature: number,
  nextHumidity: number,
): boolean {
  return (
    Math.abs(nextTemperature - previous.temperature) > TEMP_JUMP_LIMIT ||
    Math.abs(nextHumidity - previous.humidity) > HUMIDITY_JUMP_LIMIT
  );
}

function formatAge(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  if (seconds < 60) {
    return `${seconds} sn`;
  }
  const minutes = Math.floor(seconds / 60);
  return `${minutes} dk`;
}

function formatClock(date: Date): string {
  const hours = String(date.getHours()).padStart(2, '0');
  const minutes = String(date.getMinutes()).padStart(2, '0');
  const seconds = String(date.getSeconds()).padStart(2, '0');
  return `${hours}:${minutes}:${seconds}`;
}

function formatMetricAverage(metric: SessionMetric, digits: number): string {
  if (metric.count === 0) {
    return '—';
  }
  return (metric.sum / metric.count).toFixed(digits);
}

function createEmptyMetric(): SessionMetric {
  return { min: 0, max: 0, sum: 0, count: 0 };
}

function createEmptyStats(): SessionStats {
  return {
    temperature: createEmptyMetric(),
    humidity: createEmptyMetric(),
    ppm: createEmptyMetric(),
  };
}

function updateMetric(metric: SessionMetric, value: number): SessionMetric {
  if (metric.count === 0) {
    return { min: value, max: value, sum: value, count: 1 };
  }
  return {
    min: Math.min(metric.min, value),
    max: Math.max(metric.max, value),
    sum: metric.sum + value,
    count: metric.count + 1,
  };
}

function apparentTemperature(temperature: number, humidity: number): number {
  const vapor =
    (humidity / 100) *
    6.105 *
    Math.exp((17.27 * temperature) / (237.7 + temperature));
  return temperature + 0.33 * vapor - 4;
}

function getComfortMeta(
  temperature: number,
  humidity: number,
): {
  felt: number;
  label: 'İdeal' | 'Kuru' | 'Bunaltıcı' | 'Serin' | 'Ilık';
  color: string;
} {
  const felt = apparentTemperature(temperature, humidity);

  if (humidity < 35) {
    return { felt, label: 'Kuru', color: ACCENT.medium };
  }
  if (felt < 18 || temperature < 18) {
    return { felt, label: 'Serin', color: '#38BDF8' };
  }
  if (felt >= 27 || (temperature >= 26 && humidity >= 65) || humidity > 70) {
    return { felt, label: 'Bunaltıcı', color: '#F97316' };
  }
  if (felt >= 24 || temperature >= 25) {
    return { felt, label: 'Ilık', color: '#FB923C' };
  }
  return { felt, label: 'İdeal', color: ACCENT.safe };
}

function getTemperatureStatus(temperature: number): {
  label: string;
  color: string;
} {
  if (temperature < 18) {
    return { label: 'Serin', color: '#38BDF8' };
  }
  if (temperature < 24) {
    return { label: 'İdeal', color: ACCENT.safe };
  }
  if (temperature < 28) {
    return { label: 'Ilık', color: '#FB923C' };
  }
  return { label: 'Sıcak', color: '#F97316' };
}

function getHumidityStatus(humidity: number): { label: string; color: string } {
  if (humidity < 35) {
    return { label: 'Kuru', color: ACCENT.medium };
  }
  if (humidity <= 60) {
    return { label: 'İdeal', color: ACCENT.safe };
  }
  if (humidity <= 70) {
    return { label: 'Nemli', color: '#38BDF8' };
  }
  return { label: 'Yüksek', color: '#F97316' };
}

function getAdvice(
  mode: MonitorMode,
  temperature: number,
  humidity: number,
  ppm: number,
  threshold: number,
): { title: string; body: string; color: string } {
  const level = getAirQualityLevel(ppm, threshold);

  if (level === 'danger') {
    return {
      title:
        mode === 'car'
          ? 'Dış hava sirkülasyonunu açın'
          : 'Ortamı hemen havalandırın',
      body:
        mode === 'car'
          ? `Araç içi gaz ${ppm.toFixed(
              0,
            )} PPM ile ${threshold} PPM sınırını aştı. Camları kısa süre aralayın ve dış hava girişini açın.`
          : `Gaz değeri ${ppm.toFixed(
              0,
            )} PPM ile ${threshold} PPM sınırını aştı. Pencereleri açın, kaynağı kontrol edin ve ortamdan uzaklaşın.`,
      color: ACCENT.danger,
    };
  }

  if (level === 'medium') {
    return {
      title: 'Havalandırma önerilir',
      body:
        mode === 'car'
          ? 'Araç içi PPM yükseliyor. İç sirkülasyonu kapatıp dış hava alın.'
          : 'PPM orta seviyede. Pencereyi aralayarak hava değişimi sağlayın.',
      color: ACCENT.medium,
    };
  }

  if (humidity < 35) {
    return {
      title: 'Kuru hava uyarısı',
      body: `Nem %${humidity.toFixed(
        0,
      )} seviyesinde. Boğaz ve cilt kuruluğunu azaltmak için ortamı nemlendirin.`,
      color: ACCENT.medium,
    };
  }

  if (humidity > 70) {
    return {
      title: 'Yüksek nem',
      body: `Nem %${humidity.toFixed(
        0,
      )}. Küf riskini azaltmak için kısa süreli havalandırma yapın.`,
      color: '#38BDF8',
    };
  }

  if (temperature > 28) {
    return {
      title: 'Ortam sıcak',
      body: `${temperature.toFixed(
        1,
      )} °C ölçüldü. Serinletme veya taze hava dolaşımı konforu artırır.`,
      color: '#F97316',
    };
  }

  return {
    title: 'Ortam dengeli',
    body: `${MODE_LABELS[mode]} aktif. Sıcaklık, nem ve gaz değerleri izleme aralığında.`,
    color: ACCENT.safe,
  };
}

async function requestStartupPermissions(): Promise<void> {
  try {
    await notifee.requestPermission();
    await notifee.createChannel({
      id: GAS_ALERT_CHANNEL_ID,
      name: 'Gaz Alarmı',
      importance: AndroidImportance.HIGH,
      vibration: true,
      sound: 'default',
    });
  } catch {
    // Native bildirim katmanı test ortamında bulunmayabilir.
  }

  if (Platform.OS !== 'android') {
    return;
  }

  const androidVersion =
    typeof Platform.Version === 'number'
      ? Platform.Version
      : Number.parseInt(String(Platform.Version), 10);

  try {
    if (androidVersion >= 33) {
      await PermissionsAndroid.request(
        PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS,
      );
    }

    if (androidVersion >= 31) {
      await PermissionsAndroid.requestMultiple([
        PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN,
        PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT,
      ]);
    } else {
      await PermissionsAndroid.request(
        PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION,
      );
    }
  } catch {
    // İzin diyaloğu kullanılamıyorsa uygulama yine de açılır.
  }
}

async function sendGasAlert(ppm: number, threshold: number): Promise<void> {
  try {
    await notifee.displayNotification({
      id: GAS_ALERT_NOTIFICATION_ID,
      title: 'AeroSense Gaz Alarmı',
      body: `Gaz değeri ${ppm.toFixed(
        0,
      )} PPM ile ${threshold} PPM sınırını aştı. Ortamı havalandırın.`,
      android: {
        channelId: GAS_ALERT_CHANNEL_ID,
        importance: AndroidImportance.HIGH,
        pressAction: { id: 'default' },
        smallIcon: 'ic_launcher',
      },
    });
  } catch {
    // Bildirim gönderilemezse arayüz alarmı yine görünür kalır.
  }
}

function ThemeGlyph({ themeName }: { themeName: ThemeName }) {
  const theme = useTheme();
  const isDark = themeName === 'dark';

  if (isDark) {
    return (
      <View style={glyphStyles.sunWrap}>
        <View style={[glyphStyles.sunCore, { backgroundColor: theme.text }]} />
        {[0, 45, 90, 135].map(angle => (
          <View
            key={`ray-${angle}`}
            style={[
              glyphStyles.sunRay,
              {
                backgroundColor: theme.text,
                transform: [{ rotate: `${angle}deg` }],
              },
            ]}
          />
        ))}
      </View>
    );
  }

  return (
    <View style={glyphStyles.moonWrap}>
      <View style={[glyphStyles.moonBody, { backgroundColor: theme.text }]} />
      <View style={[glyphStyles.moonCut, { backgroundColor: theme.card }]} />
    </View>
  );
}

const CircularGauge = memo(
  ({
    label,
    value,
    max,
    color,
    displayValue,
    statusLabel,
    statusColor,
  }: {
    label: string;
    value: number;
    max: number;
    color: string;
    displayValue: string;
    statusLabel: string;
    statusColor: string;
  }) => {
    const theme = useTheme();
    const styles = useMemo(() => createStyles(theme), [theme]);
    const size = 138;
    const stroke = 12;
    const ticks = 80;
    const progress = clamp(value / max, 0, 1);
    const activeTicks = Math.round(progress * ticks);
    const radius = size / 2 - stroke / 2;
    const tickWidth = Math.max(3.4, ((2 * Math.PI * radius) / ticks) * 1.08);

    return (
      <View style={styles.gaugeCard}>
        <View style={[styles.gaugeWrap, { width: size, height: size }]}>
          <View
            style={[
              styles.gaugeTrack,
              {
                width: size,
                height: size,
                borderRadius: size / 2,
                borderWidth: stroke,
                borderColor: theme.track,
              },
            ]}
          />
          {Array.from({ length: ticks }, (_, index) => {
            const angle = (index / ticks) * 360 - 90;
            const on = index < activeTicks;
            return (
              <View
                key={`${label}-${index}`}
                style={[
                  styles.gaugeTick,
                  {
                    width: tickWidth,
                    height: stroke + 1,
                    marginLeft: -tickWidth / 2,
                    marginTop: -(stroke + 1) / 2,
                    transform: [
                      { rotate: `${angle}deg` },
                      { translateY: -radius },
                    ],
                  },
                  on ? { backgroundColor: color } : styles.gaugeTickIdle,
                ]}
              />
            );
          })}
          <View
            style={[
              styles.gaugeInner,
              {
                width: size - stroke * 2 - 6,
                height: size - stroke * 2 - 6,
                borderRadius: (size - stroke * 2 - 6) / 2,
                backgroundColor: theme.card,
              },
            ]}
          />
          <View style={styles.gaugeCenter}>
            <Text style={[styles.gaugeValue, { color }]}>{displayValue}</Text>
            <Text style={[styles.gaugeStatus, { color: statusColor }]}>
              {statusLabel}
            </Text>
          </View>
        </View>
        <Text style={styles.gaugeLabel}>{label}</Text>
      </View>
    );
  },
);

const TrendChart = memo(
  ({
    readings,
    metric,
    threshold,
  }: {
    readings: SensorReading[];
    metric: TrendMetric;
    threshold: number;
  }) => {
    const theme = useTheme();
    const styles = useMemo(() => createStyles(theme), [theme]);
    const [plotHeight, setPlotHeight] = useState(CHART_PLOT_HEIGHT);
    const chronological = useMemo(
      () => readings.slice(0, TREND_LIMIT).slice().reverse(),
      [readings],
    );

    const values = chronological.map(item => {
      if (metric === 'temperature') {
        return item.temperature;
      }
      if (metric === 'humidity') {
        return item.humidity;
      }
      return item.ppm;
    });

    const reference =
      metric === 'ppm' ? threshold : metric === 'temperature' ? 28 : 70;
    const dataPeak = values.length > 0 ? Math.max(...values) : 0;
    const floorMax =
      metric === 'ppm'
        ? Math.max(threshold * 1.2, 50)
        : metric === 'temperature'
        ? 40
        : 100;
    const scaleMax = niceScaleMax(Math.max(floorMax, dataPeak, reference));
    const barColor =
      metric === 'ppm'
        ? theme.ppm
        : metric === 'temperature'
        ? theme.temperature
        : theme.humidity;
    const thresholdOffset = clamp(
      (reference / scaleMax) * plotHeight,
      0,
      plotHeight,
    );
    const unit = metric === 'ppm' ? '' : metric === 'temperature' ? '°' : '%';
    const formatScale = (value: number) =>
      metric === 'temperature' ? value.toFixed(0) : value.toFixed(0);

    return (
      <View style={styles.chartBox}>
        {chronological.length === 0 ? (
          <Text style={styles.helperText}>
            Veri bekleniyor. HC-05 bağlanıp ölçüm gelene kadar grafik boş kalır.
          </Text>
        ) : (
          <View style={styles.chartRow}>
            <View style={[styles.chartScale, { height: plotHeight }]}>
              <Text style={[styles.chartScaleText, styles.chartScaleMax]}>
                {formatScale(scaleMax)}
                {unit}
              </Text>
              <Text
                style={[
                  styles.chartScaleText,
                  styles.chartScaleThreshold,
                  {
                    color: theme.danger,
                    bottom: clamp(thresholdOffset - 7, 14, plotHeight - 20),
                  },
                ]}
              >
                {formatScale(reference)}
                {unit}
              </Text>
              <Text style={[styles.chartScaleText, styles.chartScaleMin]}>
                0
              </Text>
            </View>
            <View
              style={[styles.chartPlot, { height: plotHeight }]}
              onLayout={event => {
                const nextHeight = event.nativeEvent.layout.height;
                if (nextHeight > 0 && Math.abs(nextHeight - plotHeight) > 0.5) {
                  setPlotHeight(nextHeight);
                }
              }}
            >
              <View
                pointerEvents="none"
                style={[
                  styles.thresholdLine,
                  { bottom: thresholdOffset, borderColor: theme.danger },
                ]}
              >
                {Array.from({ length: 22 }, (_, index) => (
                  <View
                    key={`dash-${index}`}
                    style={[
                      styles.thresholdDash,
                      { backgroundColor: theme.danger },
                    ]}
                  />
                ))}
              </View>
              <View style={styles.chartBars}>
                {values.map((value, index) => {
                  const height = clamp(
                    (value / scaleMax) * plotHeight,
                    3,
                    plotHeight,
                  );
                  const overLimit = metric === 'ppm' && value > threshold;
                  const isLatest = index === values.length - 1;
                  return (
                    <View
                      key={`${metric}-${index}`}
                      style={styles.chartBarSlot}
                    >
                      <View
                        style={[
                          styles.chartBar,
                          {
                            height,
                            backgroundColor: overLimit
                              ? theme.danger
                              : barColor,
                          },
                          isLatest
                            ? styles.chartBarLatest
                            : styles.chartBarMuted,
                        ]}
                      />
                    </View>
                  );
                })}
              </View>
            </View>
          </View>
        )}
        <Text style={styles.chartHint}>
          {metric === 'ppm'
            ? `Kesikli çizgi: alarm eşiği ${threshold} PPM`
            : metric === 'temperature'
            ? 'Kesikli çizgi: 28 °C konfor üst sınırı'
            : 'Kesikli çizgi: %70 nem üst sınırı'}
        </Text>
      </View>
    );
  },
);

function App() {
  const [themeName, setThemeName] = useState<ThemeName>('dark');
  const theme = themeName === 'light' ? LIGHT_THEME : DARK_THEME;

  return (
    <SafeAreaProvider>
      <ThemeContext.Provider value={theme}>
        <StatusBar
          barStyle={themeName === 'dark' ? 'light-content' : 'dark-content'}
        />
        <AppContent themeName={themeName} onThemeChange={setThemeName} />
      </ThemeContext.Provider>
    </SafeAreaProvider>
  );
}

function AppContent({
  themeName,
  onThemeChange,
}: {
  themeName: ThemeName;
  onThemeChange: (next: ThemeName) => void;
}) {
  const theme = useTheme();
  const styles = useMemo(() => createStyles(theme), [theme]);
  const insets = useSafeAreaInsets();
  const pulse = useRef(new Animated.Value(1)).current;
  const [activeTab, setActiveTab] = useState<TabKey>('panel');
  const [hasReading, setHasReading] = useState(false);
  const [temperature, setTemperature] = useState(INITIAL_TEMPERATURE);
  const [humidity, setHumidity] = useState(INITIAL_HUMIDITY);
  const [ppm, setPpm] = useState(INITIAL_PPM);
  const [mode, setMode] = useState<MonitorMode>('car');
  const [thresholds, setThresholds] = useState(DEFAULT_THRESHOLDS);
  const [history, setHistory] = useState<SensorReading[]>([]);
  const [historyFilter, setHistoryFilter] = useState<HistoryFilter>('all');
  const [serialLog, setSerialLog] = useState<SerialPacket[]>([]);
  const [stats, setStats] = useState<SessionStats>(createEmptyStats);
  const [alarmEvents, setAlarmEvents] = useState(0);
  const [connected, setConnected] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [bondedDevices, setBondedDevices] = useState<BluetoothDevice[]>([]);
  const [selectedAddress, setSelectedAddress] = useState<string | null>(null);
  const [connectedName, setConnectedName] = useState<string | null>(null);
  const [trendMetric, setTrendMetric] = useState<TrendMetric>('ppm');
  const [alertsEnabled, setAlertsEnabled] = useState(true);
  const [mutedUntil, setMutedUntil] = useState(0);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const [nowTick, setNowTick] = useState(Date.now());
  const [scenarioOpen, setScenarioOpen] = useState(false);
  const [linkDropped, setLinkDropped] = useState(false);
  const [invalidPacketCount, setInvalidPacketCount] = useState(0);
  const [connectedAt, setConnectedAt] = useState<number | null>(null);
  const [lastAddress, setLastAddress] = useState<string | null>(null);

  const deviceRef = useRef<BluetoothDevice | null>(null);
  const readSubscriptionRef = useRef<BluetoothEventSubscription | null>(null);
  const disconnectSubscriptionRef = useRef<BluetoothEventSubscription | null>(
    null,
  );
  const serialBufferRef = useRef('');
  const leftoverTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const thresholdRef = useRef(DEFAULT_THRESHOLDS.car);
  const alertSentRef = useRef(false);
  const alertsEnabledRef = useRef(true);
  const mutedUntilRef = useRef(0);
  const hasReadingRef = useRef(false);
  const connectingRef = useRef(false);
  const userDisconnectRef = useRef(false);
  const autoReconnectTriedRef = useRef(false);
  const lastAddressRef = useRef<string | null>(null);
  const lastPacketAtRef = useRef(0);
  const packetSeqRef = useRef(0);
  const connectToSelectedDeviceRef = useRef<
    ((addressOverride?: string) => Promise<void>) | null
  >(null);
  const readingRef = useRef({
    temperature: INITIAL_TEMPERATURE,
    humidity: INITIAL_HUMIDITY,
    ppm: INITIAL_PPM,
  });

  const threshold = thresholds[mode];
  const airQuality = useMemo(
    () => getAirQualityLevel(ppm, threshold),
    [ppm, threshold],
  );
  const airQualityMeta = getAirQualityMeta(airQuality);
  const comfort = useMemo(
    () => getComfortMeta(temperature, humidity),
    [temperature, humidity],
  );
  const tempStatus = useMemo(
    () => getTemperatureStatus(temperature),
    [temperature],
  );
  const humidityStatus = useMemo(() => getHumidityStatus(humidity), [humidity]);
  const advice = useMemo(
    () => getAdvice(mode, temperature, humidity, ppm, threshold),
    [mode, temperature, humidity, ppm, threshold],
  );
  const muted = mutedUntil > nowTick;
  const packetAgeMs = lastUpdated ? nowTick - lastUpdated.getTime() : 0;
  const streamStale = connected && hasReading && packetAgeMs > STALE_AFTER_MS;
  const dataFresh = hasReading && !streamStale && !linkDropped;
  const warmupRemainingMs =
    connected && connectedAt
      ? Math.max(0, SENSOR_WARMUP_MS - (nowTick - connectedAt))
      : 0;
  const liveDanger = hasReading && airQuality === 'danger';
  const statusColor = linkDropped
    ? theme.danger
    : streamStale
    ? theme.medium
    : liveDanger
    ? theme.danger
    : connected
    ? theme.connected
    : theme.idle;
  const statusLabel = connecting
    ? 'Cihaz Bekleniyor'
    : linkDropped
    ? 'Bağlantı Koptu'
    : !connected
    ? 'Bağlı Değil'
    : streamStale
    ? 'Veri Kesildi'
    : liveDanger
    ? 'Uyarı'
    : 'Bağlı';
  const waitingCopy = 'Veri bekleniyor';

  const filteredHistory = useMemo(() => {
    if (historyFilter === 'alerts') {
      return history.filter(item => item.level !== 'safe');
    }
    return history;
  }, [history, historyFilter]);

  useEffect(() => {
    thresholdRef.current = threshold;
  }, [threshold]);

  useEffect(() => {
    alertsEnabledRef.current = alertsEnabled;
  }, [alertsEnabled]);

  useEffect(() => {
    mutedUntilRef.current = mutedUntil;
  }, [mutedUntil]);

  useEffect(() => {
    if (!liveDanger && !linkDropped) {
      pulse.setValue(1);
      return;
    }

    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, {
          toValue: 0.28,
          duration: 650,
          useNativeDriver: true,
        }),
        Animated.timing(pulse, {
          toValue: 1,
          duration: 650,
          useNativeDriver: true,
        }),
      ]),
    );
    loop.start();
    return () => {
      loop.stop();
    };
  }, [linkDropped, liveDanger, pulse]);

  useEffect(() => {
    const timer = setInterval(() => {
      setNowTick(Date.now());
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  const evaluateAlarm = useCallback(async (nextPpm: number) => {
    const activeThreshold = thresholdRef.current;
    if (nextPpm > activeThreshold) {
      if (!alertSentRef.current) {
        alertSentRef.current = true;
        setAlarmEvents(count => count + 1);
        const canAlert =
          alertsEnabledRef.current && Date.now() >= mutedUntilRef.current;
        if (canAlert) {
          Vibration.vibrate([0, 420, 160, 420, 160, 640]);
          await sendGasAlert(nextPpm, activeThreshold);
        }
      }
      return;
    }
    alertSentRef.current = false;
  }, []);

  const nextPacketId = useCallback(() => {
    packetSeqRef.current += 1;
    return `${Date.now()}-${packetSeqRef.current}`;
  }, []);

  const pushSerialLine = useCallback(
    (rawLine: string, kind: 'RX' | 'DROP' = 'RX') => {
      const stamp = formatClock(new Date());
      const packet: SerialPacket = {
        id: nextPacketId(),
        line: `[${stamp}] ${kind}: ${rawLine.trim()}`,
      };
      setSerialLog(current => [packet, ...current].slice(0, SERIAL_LIMIT));
    },
    [nextPacketId],
  );

  const applyReading = useCallback(
    (
      nextTemperature: number,
      nextHumidity: number,
      nextPpm: number,
      options?: { skipJumpCheck?: boolean },
    ) => {
      const now = Date.now();
      const recentPacket =
        lastPacketAtRef.current > 0 && now - lastPacketAtRef.current < 15_000;
      if (
        !options?.skipJumpCheck &&
        hasReadingRef.current &&
        recentPacket &&
        isImplausibleJump(readingRef.current, nextTemperature, nextHumidity)
      ) {
        setInvalidPacketCount(count => count + 1);
        pushSerialLine(
          `${nextTemperature},${nextHumidity},${nextPpm} · ani sıçrama`,
          'DROP',
        );
        return;
      }

      const activeThreshold = thresholdRef.current;
      const level = getAirQualityLevel(nextPpm, activeThreshold);
      readingRef.current = {
        temperature: nextTemperature,
        humidity: nextHumidity,
        ppm: nextPpm,
      };
      hasReadingRef.current = true;
      lastPacketAtRef.current = now;
      setHasReading(true);
      setTemperature(nextTemperature);
      setHumidity(nextHumidity);
      setPpm(nextPpm);
      setLastUpdated(new Date(now));
      setStats(current => ({
        temperature: updateMetric(current.temperature, nextTemperature),
        humidity: updateMetric(current.humidity, nextHumidity),
        ppm: updateMetric(current.ppm, nextPpm),
      }));
      setHistory(current => {
        const entry: SensorReading = {
          id: nextPacketId(),
          timestamp: new Date(now),
          temperature: nextTemperature,
          humidity: nextHumidity,
          ppm: nextPpm,
          level,
          threshold: activeThreshold,
        };
        return [entry, ...current].slice(0, HISTORY_LIMIT);
      });
      evaluateAlarm(nextPpm).catch(() => undefined);
    },
    [evaluateAlarm, nextPacketId, pushSerialLine],
  );

  const consumeSerialLine = useCallback(
    (rawLine: string) => {
      const parsed = parseSensorLine(rawLine);
      if (!parsed) {
        return;
      }
      if (!parsed.ok) {
        setInvalidPacketCount(count => count + 1);
        pushSerialLine(`${rawLine.trim()} · ${parsed.reason}`, 'DROP');
        return;
      }

      const now = Date.now();
      const recentPacket =
        lastPacketAtRef.current > 0 && now - lastPacketAtRef.current < 15_000;
      if (
        hasReadingRef.current &&
        recentPacket &&
        isImplausibleJump(
          readingRef.current,
          parsed.temperature,
          parsed.humidity,
        )
      ) {
        setInvalidPacketCount(count => count + 1);
        pushSerialLine(`${rawLine.trim()} · ani sıçrama`, 'DROP');
        return;
      }

      pushSerialLine(rawLine);
      applyReading(parsed.temperature, parsed.humidity, parsed.ppm, {
        skipJumpCheck: true,
      });
    },
    [applyReading, pushSerialLine],
  );

  const clearLeftoverTimer = useCallback(() => {
    if (leftoverTimerRef.current) {
      clearTimeout(leftoverTimerRef.current);
      leftoverTimerRef.current = null;
    }
  }, []);

  const flushCompleteLeftover = useCallback(() => {
    leftoverTimerRef.current = null;
    const leftover = serialBufferRef.current.trim();
    if (!leftover || !deviceRef.current) {
      return;
    }
    const parsed = parseSensorLine(leftover);
    if (parsed?.ok) {
      consumeSerialLine(leftover);
      serialBufferRef.current = '';
    }
  }, [consumeSerialLine]);

  const handleIncomingChunk = useCallback(
    (chunk: unknown) => {
      if (!deviceRef.current) {
        return;
      }

      const text = typeof chunk === 'string' ? chunk : '';
      if (!text) {
        return;
      }

      clearLeftoverTimer();
      serialBufferRef.current += text.replace(/\0/g, '');
      if (serialBufferRef.current.length > SERIAL_BUFFER_MAX) {
        serialBufferRef.current = serialBufferRef.current.slice(
          -SERIAL_BUFFER_MAX,
        );
      }

      const normalized = serialBufferRef.current
        .replace(/\r\n/g, '\n')
        .replace(/\r/g, '\n');
      const lines = normalized.split('\n');
      serialBufferRef.current = lines.pop() ?? '';
      lines.forEach(line => {
        consumeSerialLine(line);
      });

      const leftover = parseSensorLine(serialBufferRef.current);
      if (leftover?.ok) {
        leftoverTimerRef.current = setTimeout(
          flushCompleteLeftover,
          LEFTOVER_FLUSH_MS,
        );
      }
    },
    [clearLeftoverTimer, consumeSerialLine, flushCompleteLeftover],
  );

  const clearBluetoothSubscriptions = useCallback(() => {
    readSubscriptionRef.current?.remove();
    disconnectSubscriptionRef.current?.remove();
    readSubscriptionRef.current = null;
    disconnectSubscriptionRef.current = null;
  }, []);

  const clearReconnectTimer = useCallback(() => {
    if (reconnectTimerRef.current) {
      clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
  }, []);

  const resetLinkState = useCallback(() => {
    clearBluetoothSubscriptions();
    clearLeftoverTimer();
    serialBufferRef.current = '';
    deviceRef.current = null;
    setConnected(false);
    setConnectedName(null);
    setConnectedAt(null);
  }, [clearBluetoothSubscriptions, clearLeftoverTimer]);

  const disconnectDevice = useCallback(async () => {
    userDisconnectRef.current = true;
    autoReconnectTriedRef.current = false;
    clearReconnectTimer();
    const device = deviceRef.current;
    resetLinkState();
    setLinkDropped(false);

    if (!device) {
      userDisconnectRef.current = false;
      return;
    }

    try {
      await device.disconnect();
    } catch {
      // Cihaz zaten kopmuş olabilir.
    } finally {
      userDisconnectRef.current = false;
    }
  }, [clearReconnectTimer, resetLinkState]);

  const refreshBondedDevices = useCallback(async () => {
    try {
      const devices = await RNBluetoothClassic.getBondedDevices();
      setBondedDevices(devices);
      setSelectedAddress(current => {
        if (current && devices.some(device => device.address === current)) {
          return current;
        }
        const hc05 = devices.find(device =>
          (device.name ?? '').includes('HC-05'),
        );
        return hc05?.address ?? devices[0]?.address ?? null;
      });
    } catch {
      setBondedDevices([]);
    }
  }, []);

  const handleUnexpectedDisconnect = useCallback(
    (event?: BluetoothDeviceEvent) => {
      const droppedAddress = event?.device?.address;
      const activeAddress =
        deviceRef.current?.address ?? lastAddressRef.current;
      if (droppedAddress && activeAddress && droppedAddress !== activeAddress) {
        return;
      }
      if (userDisconnectRef.current || !deviceRef.current) {
        return;
      }

      resetLinkState();
      setLinkDropped(true);
      Vibration.vibrate(240);

      if (!autoReconnectTriedRef.current && lastAddressRef.current) {
        autoReconnectTriedRef.current = true;
        clearReconnectTimer();
        reconnectTimerRef.current = setTimeout(() => {
          reconnectTimerRef.current = null;
          connectToSelectedDeviceRef.current?.().catch(() => undefined);
        }, AUTO_RECONNECT_DELAY_MS);
      }
    },
    [clearReconnectTimer, resetLinkState],
  );

  const connectToSelectedDevice = useCallback(
    async (addressOverride?: string) => {
      if (connectingRef.current) {
        return;
      }

      connectingRef.current = true;
      setConnecting(true);
      clearReconnectTimer();
      try {
        const available = await RNBluetoothClassic.isBluetoothAvailable();
        if (!available) {
          Alert.alert(
            'Bluetooth Kullanılamıyor',
            'Bu cihazda Bluetooth Classic desteği bulunamadı.',
          );
          return;
        }

        const enabled = await RNBluetoothClassic.isBluetoothEnabled();
        if (!enabled) {
          const turnedOn = await RNBluetoothClassic.requestBluetoothEnabled();
          if (!turnedOn) {
            Alert.alert(
              'Bluetooth Kapalı',
              'HC-05 cihazına bağlanmak için Bluetooth açık olmalıdır.',
            );
            return;
          }
        }

        const devices = await RNBluetoothClassic.getBondedDevices();
        setBondedDevices(devices);
        const preferredAddress =
          addressOverride ?? selectedAddress ?? lastAddressRef.current;
        const selected =
          devices.find(device => device.address === preferredAddress) ??
          devices.find(device => (device.name ?? '').includes('HC-05'));

        if (!selected) {
          Alert.alert(
            'HC-05 Bulunamadı',
            'Eşleşmiş cihazlar arasında adı HC-05 içeren bir cihaz yok. Lütfen önce HC-05 modülünü telefonunuzla eşleştirin.',
          );
          return;
        }

        const previous = deviceRef.current;
        clearBluetoothSubscriptions();
        if (previous && previous.address !== selected.address) {
          try {
            await previous.disconnect();
          } catch {
            // Önceki soket zaten kapanmış olabilir.
          }
        }

        let alreadyConnected = false;
        try {
          alreadyConnected = await selected.isConnected();
        } catch {
          alreadyConnected = false;
        }

        if (!alreadyConnected) {
          const didConnect = await selected.connect({ delimiter: '\n' });
          if (!didConnect) {
            Alert.alert(
              'Bağlantı Başarısız',
              'HC-05 cihazına bağlanılamadı. Modülün açık ve menzilde olduğundan emin olun.',
            );
            return;
          }
        }

        deviceRef.current = selected;
        serialBufferRef.current = '';
        lastPacketAtRef.current = 0;
        readSubscriptionRef.current = selected.onDataReceived(
          (event: BluetoothDeviceReadEvent) => {
            handleIncomingChunk(event?.data);
          },
        );
        disconnectSubscriptionRef.current =
          RNBluetoothClassic.onDeviceDisconnected(handleUnexpectedDisconnect);
        lastAddressRef.current = selected.address;
        autoReconnectTriedRef.current = false;
        setLastAddress(selected.address);
        setSelectedAddress(selected.address);
        setConnectedName(selected.name || selected.address);
        setConnected(true);
        setConnectedAt(Date.now());
        setLinkDropped(false);
      } catch {
        resetLinkState();
        Alert.alert(
          'Bağlantı Hatası',
          'HC-05 bağlantısı sırasında bir sorun oluştu. Bluetooth izinlerini ve eşleşmeyi kontrol edin.',
        );
      } finally {
        connectingRef.current = false;
        setConnecting(false);
      }
    },
    [
      clearBluetoothSubscriptions,
      clearReconnectTimer,
      handleIncomingChunk,
      handleUnexpectedDisconnect,
      resetLinkState,
      selectedAddress,
    ],
  );

  connectToSelectedDeviceRef.current = connectToSelectedDevice;

  const reconnectLastDevice = useCallback(() => {
    const address = lastAddressRef.current ?? lastAddress ?? selectedAddress;
    connectToSelectedDevice(address ?? undefined).catch(() => undefined);
  }, [connectToSelectedDevice, lastAddress, selectedAddress]);

  const handleBluetoothPress = useCallback(() => {
    if (connected) {
      disconnectDevice().catch(() => undefined);
      return;
    }
    connectToSelectedDevice().catch(() => undefined);
  }, [connectToSelectedDevice, connected, disconnectDevice]);

  const changeMode = useCallback(
    (nextMode: MonitorMode) => {
      setMode(nextMode);
      thresholdRef.current = thresholds[nextMode];
      if (hasReadingRef.current) {
        evaluateAlarm(readingRef.current.ppm).catch(() => undefined);
      }
    },
    [evaluateAlarm, thresholds],
  );

  const adjustThreshold = useCallback(
    (delta: number) => {
      const nextValue = clamp(
        thresholds[mode] + delta,
        THRESHOLD_MIN,
        THRESHOLD_MAX,
      );
      thresholdRef.current = nextValue;
      setThresholds(current => ({ ...current, [mode]: nextValue }));
      if (hasReadingRef.current) {
        evaluateAlarm(readingRef.current.ppm).catch(() => undefined);
      }
    },
    [evaluateAlarm, mode, thresholds],
  );

  const applySimulation = useCallback(
    (nextPpm: number) => {
      const nextTemperature = hasReadingRef.current
        ? readingRef.current.temperature
        : INITIAL_TEMPERATURE;
      const nextHumidity = hasReadingRef.current
        ? readingRef.current.humidity
        : INITIAL_HUMIDITY;
      applyReading(nextTemperature, nextHumidity, nextPpm, {
        skipJumpCheck: true,
      });
    },
    [applyReading],
  );

  const toggleMute = useCallback(() => {
    if (mutedUntilRef.current > Date.now()) {
      setMutedUntil(0);
      return;
    }
    Vibration.cancel();
    setMutedUntil(Date.now() + MUTE_DURATION_MS);
  }, []);

  const clearHistory = useCallback(() => {
    setHistory([]);
    setSerialLog([]);
    setAlarmEvents(0);
    setInvalidPacketCount(0);
    if (!hasReadingRef.current) {
      setStats(createEmptyStats());
      return;
    }
    setStats({
      temperature: updateMetric(
        createEmptyMetric(),
        readingRef.current.temperature,
      ),
      humidity: updateMetric(createEmptyMetric(), readingRef.current.humidity),
      ppm: updateMetric(createEmptyMetric(), readingRef.current.ppm),
    });
  }, []);

  const shareSummary = useCallback(async () => {
    const avgTemp = formatMetricAverage(stats.temperature, 1);
    const avgHum = formatMetricAverage(stats.humidity, 0);
    const avgPpm = formatMetricAverage(stats.ppm, 0);
    const message = [
      'AeroSense Oturum Özeti',
      `Zaman: ${formatClock(new Date())}`,
      `Mod: ${MODE_LABELS[mode]} · Eşik: ${threshold} PPM`,
      `Kayıt: ${history.length} · Alarm olayı: ${alarmEvents}`,
      stats.temperature.count
        ? `Sıcaklık  min ${stats.temperature.min.toFixed(
            1,
          )} / max ${stats.temperature.max.toFixed(1)} / ort ${avgTemp} °C`
        : 'Sıcaklık  min — / max — / ort — °C',
      stats.humidity.count
        ? `Nem       min ${stats.humidity.min.toFixed(
            0,
          )} / max ${stats.humidity.max.toFixed(0)} / ort ${avgHum} %`
        : 'Nem       min — / max — / ort — %',
      stats.ppm.count
        ? `PPM       min ${stats.ppm.min.toFixed(
            0,
          )} / max ${stats.ppm.max.toFixed(0)} / ort ${avgPpm}`
        : 'PPM       min — / max — / ort —',
      hasReading
        ? `Son ölçüm: ${temperature.toFixed(1)} °C · %${humidity.toFixed(
            0,
          )} · ${ppm.toFixed(0)} PPM`
        : 'Son ölçüm: Veri bekleniyor',
    ].join('\n');

    try {
      await Share.share({ message, title: 'AeroSense Özeti' });
    } catch {
      Alert.alert('Paylaşım', 'Özet paylaşılamadı.');
    }
  }, [
    alarmEvents,
    history.length,
    hasReading,
    humidity,
    mode,
    ppm,
    stats,
    temperature,
    threshold,
  ]);

  useEffect(() => {
    requestStartupPermissions().catch(() => undefined);
    refreshBondedDevices().catch(() => undefined);
    return () => {
      clearReconnectTimer();
      clearLeftoverTimer();
      disconnectDevice().catch(() => undefined);
    };
  }, [
    clearLeftoverTimer,
    clearReconnectTimer,
    disconnectDevice,
    refreshBondedDevices,
  ]);

  const mediumSimulationPpm = Math.round(threshold * 0.8);
  const heroTone = !hasReading
    ? {
        backgroundColor: theme.card,
        borderColor: theme.cardBorder,
      }
    : airQuality === 'danger'
    ? {
        backgroundColor: theme.alarmDangerBg,
        borderColor: theme.alarmDangerBorder,
      }
    : airQuality === 'medium'
    ? {
        backgroundColor: theme.alarmMediumBg,
        borderColor: theme.alarmMediumBorder,
      }
    : {
        backgroundColor: theme.alarmSafeBg,
        borderColor: theme.alarmSafeBorder,
      };
  const waitingTone = theme.idle;
  const alarmTitle = !hasReading
    ? waitingCopy
    : linkDropped
    ? 'Bağlantı koptu'
    : streamStale
    ? 'Veri akışı durdu'
    : airQuality === 'danger'
    ? 'Tehlikeli gaz algılandı'
    : airQuality === 'medium'
    ? 'Havalandırma önerilir'
    : 'Güvenli aralık';
  const alarmBody = !hasReading
    ? connected
      ? 'HC-05 bağlı. Arduino’dan ilk sicaklik,nem,gaz paketi bekleniyor.'
      : 'HC-05 bağlı değil. Arduino’dan ölçüm gelene kadar değerler bekleniyor.'
    : linkDropped
    ? 'Gösterilen değerler son ölçüme aittir. HC-05 bağlantısını yeniden kurun.'
    : streamStale
    ? `Son paket ${formatAge(
        packetAgeMs,
      )} önce geldi. Değerler bayat; kablo, menzil ve Arduino akışını kontrol edin.`
    : airQuality === 'danger'
    ? muted
      ? 'Sınır aşıldı. Uyarı geçici olarak susturuldu; ortamı havalandırın.'
      : 'Gaz sınırı aşıldı. Ortamı hemen havalandırın.'
    : airQuality === 'medium'
    ? 'Gaz değeri yükseliyor. Ortamı havalandırmanız önerilir.'
    : 'Değerler güvenli aralıkta. Alarm yalnızca tehlike sınırında tetiklenir.';
  const gaugeStatusFallback = hasReading
    ? dataFresh
      ? null
      : 'Son değer'
    : waitingCopy;

  const renderPanel = () => (
    <ScrollView
      contentContainerStyle={styles.content}
      showsVerticalScrollIndicator={false}
    >
      {warmupRemainingMs > 0 ? (
        <View style={styles.noticeCard}>
          <Text style={styles.noticeTitle}>MQ-135 ısınıyor</Text>
          <Text style={styles.helperText}>
            Kararlı gaz ölçümü için yaklaşık{' '}
            {Math.ceil(warmupRemainingMs / 1000)} sn bekleyin. Bu sürede gelen
            paketler yine gösterilir.
          </Text>
        </View>
      ) : null}
      <View style={styles.gaugeRow}>
        <CircularGauge
          label="Sıcaklık"
          value={hasReading ? temperature : 0}
          max={50}
          color={hasReading ? theme.temperature : waitingTone}
          displayValue={hasReading ? `${temperature.toFixed(1)}°` : '--'}
          statusLabel={gaugeStatusFallback ?? tempStatus.label}
          statusColor={
            dataFresh
              ? tempStatus.color
              : hasReading
              ? theme.medium
              : waitingTone
          }
        />
        <CircularGauge
          label="Nem"
          value={hasReading ? humidity : 0}
          max={100}
          color={hasReading ? theme.humidity : waitingTone}
          displayValue={hasReading ? `%${humidity.toFixed(0)}` : '--'}
          statusLabel={gaugeStatusFallback ?? humidityStatus.label}
          statusColor={
            dataFresh
              ? humidityStatus.color
              : hasReading
              ? theme.medium
              : waitingTone
          }
        />
      </View>

      <View style={[styles.heroCard, heroTone]}>
        <View style={styles.rowBetween}>
          <Text style={styles.heroEyebrow}>Hava Kalitesi</Text>
          <View
            style={[
              styles.badge,
              {
                backgroundColor: hasReading
                  ? `${airQualityMeta.color}22`
                  : `${waitingTone}22`,
              },
            ]}
          >
            <Text
              style={[
                styles.badgeText,
                { color: hasReading ? airQualityMeta.color : waitingTone },
              ]}
            >
              {hasReading ? airQualityMeta.label : waitingCopy}
            </Text>
          </View>
        </View>
        <Text
          style={[
            styles.ppmValue,
            { color: hasReading ? airQualityMeta.color : waitingTone },
          ]}
        >
          {hasReading ? ppm.toFixed(0) : '--'}
          <Text style={styles.ppmUnit}> PPM</Text>
        </Text>
        <Text style={styles.helperText}>
          {MODE_LABELS[mode]} · Sınır {threshold} PPM
        </Text>
        <View
          style={[
            styles.heroDivider,
            {
              backgroundColor: hasReading
                ? `${airQualityMeta.color}33`
                : theme.cardBorder,
            },
          ]}
        />
        <Text
          style={[
            styles.alarmTitle,
            { color: hasReading ? airQualityMeta.color : waitingTone },
          ]}
        >
          {alarmTitle}
        </Text>
        <Text style={styles.alarmBody}>{alarmBody}</Text>
      </View>

      <View style={styles.card}>
        <Text style={styles.sectionTitle}>Hissedilen Sıcaklık & Konfor</Text>
        <View style={styles.rowBetween}>
          <View>
            <Text style={styles.feltValue}>
              {hasReading ? `${comfort.felt.toFixed(1)} °C` : '--'}
            </Text>
            <Text style={styles.helperText}>
              {hasReading
                ? `${temperature.toFixed(
                    1,
                  )} °C ve %{humidity.toFixed(0)} neme göre`
                : waitingCopy}
            </Text>
          </View>
          <View
            style={[
              styles.badge,
              {
                backgroundColor: hasReading
                  ? `${comfort.color}22`
                  : `${waitingTone}22`,
              },
            ]}
          >
            <Text
              style={[
                styles.badgeText,
                { color: hasReading ? comfort.color : waitingTone },
              ]}
            >
              {hasReading ? comfort.label : waitingCopy}
            </Text>
          </View>
        </View>
      </View>

      <View style={styles.card}>
        <Text style={styles.sectionTitle}>Oturum İstatistikleri</Text>
        <View style={styles.statsHeader}>
          <Text style={[styles.statsHeadCell, styles.statsLabel]} />
          <Text style={styles.statsHeadCell}>Min</Text>
          <Text style={styles.statsHeadCell}>Max</Text>
          <Text style={styles.statsHeadCell}>Ort</Text>
        </View>
        <View style={styles.statsRow}>
          <Text style={[styles.statsLabel, { color: theme.temperature }]}>
            Sıc
          </Text>
          <Text style={styles.statsCell}>
            {stats.temperature.count ? stats.temperature.min.toFixed(1) : '—'}
          </Text>
          <Text style={styles.statsCell}>
            {stats.temperature.count ? stats.temperature.max.toFixed(1) : '—'}
          </Text>
          <Text style={styles.statsCell}>
            {formatMetricAverage(stats.temperature, 1)}
          </Text>
        </View>
        <View style={styles.statsRow}>
          <Text style={[styles.statsLabel, { color: theme.humidity }]}>
            Nem
          </Text>
          <Text style={styles.statsCell}>
            {stats.humidity.count ? stats.humidity.min.toFixed(0) : '—'}
          </Text>
          <Text style={styles.statsCell}>
            {stats.humidity.count ? stats.humidity.max.toFixed(0) : '—'}
          </Text>
          <Text style={styles.statsCell}>
            {formatMetricAverage(stats.humidity, 0)}
          </Text>
        </View>
        <View style={styles.statsRow}>
          <Text style={[styles.statsLabel, { color: theme.ppm }]}>PPM</Text>
          <Text style={styles.statsCell}>
            {stats.ppm.count ? stats.ppm.min.toFixed(0) : '—'}
          </Text>
          <Text style={styles.statsCell}>
            {stats.ppm.count ? stats.ppm.max.toFixed(0) : '—'}
          </Text>
          <Text style={styles.statsCell}>
            {formatMetricAverage(stats.ppm, 0)}
          </Text>
        </View>
      </View>

      <View style={styles.card}>
        <Text style={styles.sectionTitle}>Canlı Trend</Text>
        <View style={styles.segmentRow}>
          {(
            [
              ['ppm', 'PPM'],
              ['temperature', 'Sıcaklık'],
              ['humidity', 'Nem'],
            ] as [TrendMetric, string][]
          ).map(([key, label]) => (
            <Pressable
              key={key}
              onPress={() => setTrendMetric(key)}
              style={[
                styles.segmentButton,
                trendMetric === key && styles.segmentButtonActive,
              ]}
            >
              <Text
                style={[
                  styles.segmentText,
                  trendMetric === key && styles.segmentTextActive,
                ]}
              >
                {label}
              </Text>
            </Pressable>
          ))}
        </View>
        <TrendChart
          readings={history}
          metric={trendMetric}
          threshold={threshold}
        />
      </View>

      <View
        style={[
          styles.card,
          { borderColor: hasReading ? `${advice.color}66` : theme.cardBorder },
        ]}
      >
        <Text style={styles.sectionTitle}>Akıllı Durum Önerisi</Text>
        <Text
          style={[
            styles.adviceTitle,
            {
              color: dataFresh
                ? advice.color
                : hasReading
                ? theme.medium
                : waitingTone,
            },
          ]}
        >
          {!hasReading
            ? waitingCopy
            : linkDropped
            ? 'Bağlantıyı yeniden kurun'
            : streamStale
            ? 'Canlı veri bekleniyor'
            : advice.title}
        </Text>
        <Text style={styles.helperText}>
          {!hasReading
            ? 'HC-05 bağlantısı kurulup ölçüm gelince öneriler burada güncellenir.'
            : linkDropped
            ? 'Son ölçüm saklandı. Cihaz sekmesinden veya üstteki uyarıdan HC-05’e yeniden bağlanın.'
            : streamStale
            ? 'Arduino paket göndermeyi kesti. Isınma, kablo veya Bluetooth menzilini kontrol edin.'
            : advice.body}
        </Text>
      </View>

      <View style={styles.actionRow}>
        <Pressable
          onPress={() => changeMode('car')}
          style={[styles.modeButton, mode === 'car' && styles.modeButtonActive]}
        >
          <Text style={styles.modeButtonText}>Araç İçi Modu</Text>
          <Text style={styles.modeButtonHint}>{thresholds.car} PPM</Text>
        </Pressable>
        <Pressable
          onPress={() => changeMode('home')}
          style={[
            styles.modeButton,
            mode === 'home' && styles.modeButtonActive,
          ]}
        >
          <Text style={styles.modeButtonText}>Ev Modu</Text>
          <Text style={styles.modeButtonHint}>{thresholds.home} PPM</Text>
        </Pressable>
      </View>

      <View style={styles.scenarioPanel}>
        <Pressable
          onPress={() => setScenarioOpen(current => !current)}
          style={styles.scenarioHeader}
        >
          <View>
            <Text style={styles.scenarioTitle}>Senaryo Testi</Text>
            <Text style={styles.scenarioHint}>
              Yalnızca elle tıklanınca tek seferlik değer gösterir
            </Text>
          </View>
          <Text style={styles.scenarioChevron}>{scenarioOpen ? '▴' : '▾'}</Text>
        </Pressable>
        {scenarioOpen ? (
          <View style={styles.scenarioChips}>
            <Pressable
              onPress={() => applySimulation(75)}
              style={[styles.scenarioChip, { borderColor: theme.safe }]}
            >
              <Text style={[styles.scenarioChipText, { color: theme.safe }]}>
                75 İyi
              </Text>
            </Pressable>
            <Pressable
              onPress={() => applySimulation(mediumSimulationPpm)}
              style={[styles.scenarioChip, { borderColor: theme.medium }]}
            >
              <Text style={[styles.scenarioChipText, { color: theme.medium }]}>
                Orta
              </Text>
            </Pressable>
            <Pressable
              onPress={() => applySimulation(320)}
              style={[styles.scenarioChip, { borderColor: theme.danger }]}
            >
              <Text style={[styles.scenarioChipText, { color: theme.danger }]}>
                320 Alarm
              </Text>
            </Pressable>
          </View>
        ) : null}
      </View>
    </ScrollView>
  );

  const renderHistory = () => (
    <View style={styles.tabBody}>
      <View style={styles.historyToolbar}>
        <View style={styles.segmentRow}>
          <Pressable
            onPress={() => setHistoryFilter('all')}
            style={[
              styles.segmentButton,
              historyFilter === 'all' && styles.segmentButtonActive,
            ]}
          >
            <Text
              style={[
                styles.segmentText,
                historyFilter === 'all' && styles.segmentTextActive,
              ]}
            >
              Tümü
            </Text>
          </Pressable>
          <Pressable
            onPress={() => setHistoryFilter('alerts')}
            style={[
              styles.segmentButton,
              historyFilter === 'alerts' && styles.segmentButtonActive,
            ]}
          >
            <Text
              style={[
                styles.segmentText,
                historyFilter === 'alerts' && styles.segmentTextActive,
              ]}
            >
              Sadece Uyarılar
            </Text>
          </Pressable>
        </View>
        <Text style={styles.counterText}>
          Alarm sınırı {alarmEvents} kez aşıldı · {history.length} kayıt
        </Text>
        <View style={styles.actionRow}>
          <Pressable
            onPress={clearHistory}
            style={[styles.secondaryButton, styles.flexButton]}
          >
            <Text style={styles.secondaryButtonText}>Geçmişi Temizle</Text>
          </Pressable>
          <Pressable
            onPress={() => shareSummary().catch(() => undefined)}
            style={styles.primaryButtonFlex}
          >
            <Text style={styles.primaryButtonText}>Özeti Paylaş</Text>
          </Pressable>
        </View>
      </View>

      <View style={styles.tableHeader}>
        <Text style={[styles.tableHead, styles.colTime]}>Saat</Text>
        <Text style={[styles.tableHead, styles.colMetric]}>Sıc</Text>
        <Text style={[styles.tableHead, styles.colMetric]}>Nem</Text>
        <Text style={[styles.tableHead, styles.colPpm]}>PPM</Text>
        <Text style={[styles.tableHead, styles.colBadge, styles.colBadgeHead]}>
          Durum
        </Text>
      </View>

      {filteredHistory.length === 0 ? (
        <Text style={[styles.helperText, styles.emptyPad]}>
          {historyFilter === 'alerts'
            ? 'Uyarı kaydı yok.'
            : history.length === 0
            ? 'Veri bekleniyor. HC-05 bağlanıp ölçüm gelene kadar kayıt yok.'
            : 'Henüz kayıtlı ölçüm yok.'}
        </Text>
      ) : (
        <FlatList
          data={filteredHistory}
          keyExtractor={item => item.id}
          contentContainerStyle={styles.listPad}
          renderItem={({ item }) => {
            const meta = getAirQualityMeta(item.level);
            return (
              <View style={styles.historyRow}>
                <Text
                  style={[styles.historyTime, styles.colTime]}
                  numberOfLines={1}
                >
                  {item.timestamp instanceof Date
                    ? formatClock(item.timestamp)
                    : '--:--:--'}
                </Text>
                <Text
                  style={[styles.historyMetric, styles.colMetric]}
                  numberOfLines={1}
                >
                  {item.temperature.toFixed(1)}°
                </Text>
                <Text
                  style={[styles.historyMetric, styles.colMetric]}
                  numberOfLines={1}
                >
                  %{item.humidity.toFixed(0)}
                </Text>
                <Text
                  style={[styles.historyPpm, styles.colPpm]}
                  numberOfLines={1}
                >
                  {item.ppm.toFixed(0)}
                </Text>
                <View style={styles.colBadge}>
                  <View
                    style={[
                      styles.historyBadge,
                      { backgroundColor: `${meta.color}22` },
                    ]}
                  >
                    <Text
                      style={[styles.rowBadge, { color: meta.color }]}
                      numberOfLines={1}
                    >
                      {meta.shortLabel}
                    </Text>
                  </View>
                </View>
              </View>
            );
          }}
        />
      )}
    </View>
  );

  const renderDevice = () => (
    <ScrollView
      contentContainerStyle={styles.content}
      showsVerticalScrollIndicator={false}
    >
      <View style={styles.card}>
        <Text style={styles.sectionTitle}>Görünüm / Tema</Text>
        <Text style={styles.helperText}>
          Arayüzü karanlık veya aydınlık görünüme anında geçirin.
        </Text>
        <View style={styles.themeSwitchRow}>
          <Pressable
            onPress={() => onThemeChange('dark')}
            style={[
              styles.themeOption,
              themeName === 'dark' && styles.themeOptionActive,
            ]}
          >
            <Text
              style={[
                styles.themeOptionText,
                themeName === 'dark' && styles.themeOptionTextActive,
              ]}
            >
              Karanlık
            </Text>
          </Pressable>
          <Pressable
            onPress={() => onThemeChange('light')}
            style={[
              styles.themeOption,
              themeName === 'light' && styles.themeOptionActive,
            ]}
          >
            <Text
              style={[
                styles.themeOptionText,
                themeName === 'light' && styles.themeOptionTextActive,
              ]}
            >
              Aydınlık
            </Text>
          </Pressable>
        </View>
        <View style={styles.switchRow}>
          <View style={styles.switchCopy}>
            <Text style={styles.switchTitle}>Aydınlık mod</Text>
            <Text style={styles.helperText}>
              Kapalıyken karanlık tema kullanılır.
            </Text>
          </View>
          <Switch
            value={themeName === 'light'}
            onValueChange={enabled => onThemeChange(enabled ? 'light' : 'dark')}
            trackColor={{ false: theme.track, true: '#93C5FD' }}
            thumbColor={themeName === 'light' ? theme.button : theme.muted}
          />
        </View>
      </View>

      <View style={styles.card}>
        <Text style={styles.sectionTitle}>HC-05 Bağlantısı</Text>
        <Text style={styles.helperText}>
          {connected
            ? `${
                connectedName ?? 'HC-05'
              } bağlı. Arduino verisi: sicaklik,nem,gaz`
            : linkDropped
            ? 'Bağlantı beklenmedik şekilde koptu. Son cihazı tek dokunuşla yeniden bağlayabilirsiniz.'
            : 'Eşleşmiş HC-05 cihazını seçip bağlanın.'}
        </Text>
        <View
          style={[
            styles.statusPill,
            {
              borderColor: connected
                ? theme.connected
                : linkDropped
                ? theme.danger
                : theme.idle,
            },
          ]}
        >
          <View
            style={[
              styles.statusDotSmall,
              {
                backgroundColor: connected
                  ? theme.connected
                  : linkDropped
                  ? theme.danger
                  : theme.idle,
              },
            ]}
          />
          <Text style={styles.statusPillText}>
            {connected
              ? 'Bağlı'
              : linkDropped
              ? 'Bağlantı koptu'
              : 'Bağlı değil'}
          </Text>
        </View>
        {linkDropped ? (
          <Pressable
            onPress={reconnectLastDevice}
            disabled={connecting}
            style={styles.secondaryButton}
          >
            <Text style={styles.secondaryButtonText}>
              {connecting
                ? 'Yeniden bağlanıyor...'
                : 'Son Cihaza Yeniden Bağlan'}
            </Text>
          </Pressable>
        ) : null}
        <Pressable
          onPress={() => refreshBondedDevices().catch(() => undefined)}
          style={styles.secondaryButton}
        >
          <Text style={styles.secondaryButtonText}>
            Eşleşmiş Cihazları Yenile
          </Text>
        </Pressable>
        {bondedDevices.length === 0 ? (
          <Text style={styles.helperText}>
            Listelenecek eşleşmiş cihaz yok. HC-05’i telefon ayarlarından
            eşleştirin.
          </Text>
        ) : (
          bondedDevices.map(device => {
            const selected = device.address === selectedAddress;
            return (
              <Pressable
                key={device.address}
                onPress={() => setSelectedAddress(device.address)}
                style={[styles.deviceRow, selected && styles.deviceRowActive]}
              >
                <Text style={styles.deviceName}>
                  {device.name || 'İsimsiz cihaz'}
                </Text>
                <Text style={styles.deviceAddress}>{device.address}</Text>
              </Pressable>
            );
          })
        )}
        <Pressable
          onPress={handleBluetoothPress}
          disabled={connecting}
          style={[
            styles.primaryButton,
            connected && styles.connectedButton,
            connecting && styles.disabledButton,
          ]}
        >
          <Text style={styles.primaryButtonText}>
            {connecting
              ? 'Bağlanıyor...'
              : connected
              ? 'Bağlantıyı Kes'
              : 'Bağlan'}
          </Text>
        </Pressable>
      </View>

      <View style={styles.card}>
        <Text style={styles.sectionTitle}>Alarm Eşiği</Text>
        <Text style={styles.helperText}>
          {MODE_LABELS[mode]} için sınırı 10 PPM adımlarla 50–500 arasında
          ayarlayın.
        </Text>
        <View style={styles.thresholdRow}>
          <Pressable
            onPress={() => adjustThreshold(-THRESHOLD_STEP)}
            style={styles.stepButton}
          >
            <Text style={styles.stepButtonText}>−</Text>
          </Pressable>
          <View style={styles.thresholdValueBox}>
            <Text style={styles.thresholdValue}>{threshold} PPM</Text>
          </View>
          <Pressable
            onPress={() => adjustThreshold(THRESHOLD_STEP)}
            style={styles.stepButton}
          >
            <Text style={styles.stepButtonText}>+</Text>
          </Pressable>
        </View>
      </View>

      <View style={styles.card}>
        <Text style={styles.sectionTitle}>Alarm Kontrolleri</Text>
        <View style={styles.switchRow}>
          <View style={styles.switchCopy}>
            <Text style={styles.switchTitle}>Sesli / Titreşimli Uyarı</Text>
            <Text style={styles.helperText}>
              Tehlike anında titreşim ve bildirim gönderilir.
            </Text>
          </View>
          <Switch
            value={alertsEnabled}
            onValueChange={setAlertsEnabled}
            trackColor={{ false: theme.track, true: '#065F46' }}
            thumbColor={alertsEnabled ? '#34D399' : theme.muted}
          />
        </View>
        <Pressable onPress={toggleMute} style={styles.secondaryButton}>
          <Text style={styles.secondaryButtonText}>
            {muted ? 'Susturmayı Kaldır' : 'Alarmı Geçici Sustur'}
          </Text>
        </Pressable>
        {muted ? (
          <Text style={styles.helperText}>
            Uyarı 60 saniye boyunca sessiz. Kart rengi değişmeye devam eder.
          </Text>
        ) : null}
      </View>

      <View style={styles.terminalCard}>
        <Text style={styles.sectionTitle}>Canlı Seri Veri</Text>
        <Text style={styles.helperText}>
          Son 15 ham paket · sicaklik,nem,gaz
          {invalidPacketCount > 0
            ? ` · ${invalidPacketCount} geçersiz/uç paket elendi`
            : ''}
        </Text>
        <View style={styles.terminalBox}>
          {serialLog.length === 0 ? (
            <Text style={styles.terminalLine}>Veri bekleniyor · RX yok</Text>
          ) : (
            serialLog.map(packet => (
              <Text key={packet.id} style={styles.terminalLine}>
                {packet.line}
              </Text>
            ))
          )}
        </View>
      </View>
    </ScrollView>
  );

  const renderGuide = () => (
    <ScrollView
      contentContainerStyle={styles.content}
      showsVerticalScrollIndicator={false}
    >
      <View style={styles.card}>
        <Text style={styles.sectionTitle}>MQ-135 PPM Aralıkları</Text>
        {PPM_GUIDE.map(row => (
          <View key={row.range} style={styles.guideRow}>
            <View
              style={[styles.guideSwatch, { backgroundColor: row.color }]}
            />
            <View style={styles.guideCopy}>
              <Text style={styles.guideRange}>
                {row.range} · {row.label}
              </Text>
              <Text style={styles.helperText}>{row.detail}</Text>
            </View>
          </View>
        ))}
      </View>

      <View style={styles.card}>
        <Text style={styles.sectionTitle}>
          Hızlı Eşleştirme ve Kullanım İpuçları
        </Text>
        {QUICK_TIPS.map((tip, index) => (
          <View key={tip} style={styles.tipRow}>
            <View style={styles.tipIndex}>
              <Text style={styles.tipIndexText}>{index + 1}</Text>
            </View>
            <Text style={styles.tipText}>{tip}</Text>
          </View>
        ))}
      </View>

      <View style={styles.card}>
        <Text style={styles.sectionTitle}>Sistem Bilgisi</Text>
        <Text style={styles.guideBody}>
          AeroSense; Arduino UNO R3 üzerinde DHT11 sıcaklık/nem sensörü, MQ-135
          hava kalitesi sensörü ve HC-05 Bluetooth modülü ile çalışan bir ortam
          izleme sistemidir. Arduino her satırda sicaklik,nem,gaz biçiminde veri
          gönderir. Uygulama bu paketi ayrıştırır, araç içi ve ev eşiklerine
          göre alarm üretir.
        </Text>
        <Text style={styles.guideMeta}>
          Varsayılan eşikler: Araç 150 PPM · Ev 250 PPM
        </Text>
        <Text style={styles.guideMeta}>
          Bluetooth Classic HC-05 · DHT11 · MQ-135
        </Text>
      </View>
    </ScrollView>
  );

  return (
    <View style={[styles.screen, { paddingTop: insets.top + 8 }]}>
      <View style={styles.header}>
        <View style={styles.headerCopy}>
          <Text style={styles.appTitle}>AeroSense</Text>
          <Text style={styles.appSubtitle}>Hava kalitesi ve ortam izleme</Text>
        </View>
        <View style={styles.headerRight}>
          <View style={styles.headerActions}>
            <Pressable
              onPress={() =>
                onThemeChange(themeName === 'dark' ? 'light' : 'dark')
              }
              style={styles.themeButton}
              accessibilityLabel="Tema değiştir"
            >
              <ThemeGlyph themeName={themeName} />
            </Pressable>
            <View style={styles.statusBlock}>
              <View style={styles.statusRow}>
                <Animated.View
                  style={[
                    styles.statusDot,
                    { backgroundColor: statusColor },
                    liveDanger || linkDropped
                      ? { opacity: pulse }
                      : styles.statusDotSteady,
                  ]}
                />
                <Text style={[styles.statusLabel, { color: statusColor }]}>
                  {statusLabel}
                </Text>
              </View>
              <Text style={styles.lastUpdate}>
                {linkDropped
                  ? 'Bağlantı koptu'
                  : streamStale
                  ? `Bayat veri · ${formatAge(packetAgeMs)}`
                  : !connected && !hasReading
                  ? 'Cihaz Bekleniyor'
                  : `Son güncelleme: ${
                      lastUpdated ? formatClock(lastUpdated) : '--:--:--'
                    }`}
              </Text>
            </View>
          </View>
        </View>
      </View>

      {linkDropped || streamStale ? (
        <View
          style={[
            styles.linkBanner,
            {
              backgroundColor: linkDropped
                ? theme.alarmDangerBg
                : theme.alarmMediumBg,
              borderColor: linkDropped
                ? theme.alarmDangerBorder
                : theme.alarmMediumBorder,
            },
          ]}
        >
          <View style={styles.linkBannerCopy}>
            <Text style={styles.linkBannerTitle}>
              {linkDropped ? 'HC-05 bağlantısı koptu' : 'Veri akışı kesildi'}
            </Text>
            <Text style={styles.linkBannerBody}>
              {linkDropped
                ? 'Son ölçümler ekranda duruyor. Araç veya oda izlemesine devam etmek için yeniden bağlanın.'
                : `HC-05 bağlı görünüyor ama ${formatAge(
                    packetAgeMs,
                  )}dir paket yok. Gösterilen değerler bayat.`}
            </Text>
          </View>
          {linkDropped ? (
            <Pressable
              onPress={reconnectLastDevice}
              disabled={connecting}
              style={styles.linkBannerButton}
            >
              <Text style={styles.linkBannerButtonText}>
                {connecting ? '...' : 'Bağlan'}
              </Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}

      <View style={styles.main}>
        {activeTab === 'panel'
          ? renderPanel()
          : activeTab === 'history'
          ? renderHistory()
          : activeTab === 'device'
          ? renderDevice()
          : renderGuide()}
      </View>

      <View
        style={[styles.tabBar, { paddingBottom: Math.max(insets.bottom, 10) }]}
      >
        {TABS.map(tab => {
          const active = activeTab === tab.key;
          return (
            <Pressable
              key={tab.key}
              onPress={() => setActiveTab(tab.key)}
              style={[styles.tabItem, active && styles.tabItemActive]}
            >
              {active ? (
                <View style={styles.tabIndicator} />
              ) : (
                <View style={styles.tabIndicatorSpacer} />
              )}
              <Text style={[styles.tabLabel, active && styles.tabLabelActive]}>
                {tab.label}
              </Text>
              <Text style={[styles.tabHint, active && styles.tabHintActive]}>
                {tab.hint}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const glyphStyles = StyleSheet.create({
  sunWrap: {
    width: 18,
    height: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sunCore: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  sunRay: {
    position: 'absolute',
    width: 1.5,
    height: 16,
    borderRadius: 1,
  },
  moonWrap: {
    width: 16,
    height: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  moonBody: {
    width: 14,
    height: 14,
    borderRadius: 7,
  },
  moonCut: {
    position: 'absolute',
    width: 11,
    height: 11,
    borderRadius: 6,
    right: -1,
    top: 0,
  },
});

function createStyles(theme: ThemePalette) {
  const isLight = theme.name === 'light';
  const cardShadow = isLight
    ? {
        shadowColor: '#0F172A',
        shadowOffset: { width: 0, height: 1 },
        shadowOpacity: 0.06,
        shadowRadius: 8,
        elevation: 2,
      }
    : {};

  return StyleSheet.create({
    screen: {
      flex: 1,
      backgroundColor: theme.background,
    },
    header: {
      paddingHorizontal: 18,
      paddingBottom: 12,
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'flex-start',
      gap: 10,
    },
    headerCopy: {
      flex: 1,
      paddingRight: 6,
    },
    headerRight: {
      alignItems: 'flex-end',
    },
    headerActions: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: 8,
    },
    themeButton: {
      width: 36,
      height: 36,
      borderRadius: 12,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: theme.card,
      borderWidth: 1,
      borderColor: theme.cardBorder,
      ...cardShadow,
    },
    statusBlock: {
      alignItems: 'flex-end',
      paddingTop: 2,
    },
    statusRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
    },
    statusDot: {
      width: 9,
      height: 9,
      borderRadius: 5,
    },
    statusDotSteady: {
      opacity: 1,
    },
    statusDotSmall: {
      width: 8,
      height: 8,
      borderRadius: 4,
    },
    statusLabel: {
      fontSize: 12,
      fontWeight: '800',
      letterSpacing: 0.2,
    },
    lastUpdate: {
      color: theme.muted,
      fontSize: 11,
      marginTop: 4,
    },
    linkBanner: {
      marginHorizontal: 16,
      marginBottom: 10,
      borderRadius: 16,
      borderWidth: 1,
      paddingHorizontal: 14,
      paddingVertical: 12,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
    },
    linkBannerCopy: {
      flex: 1,
    },
    linkBannerTitle: {
      color: theme.text,
      fontWeight: '800',
      fontSize: 14,
      marginBottom: 2,
    },
    linkBannerBody: {
      color: theme.muted,
      fontSize: 12,
      lineHeight: 17,
    },
    linkBannerButton: {
      backgroundColor: theme.button,
      borderRadius: 12,
      paddingHorizontal: 12,
      paddingVertical: 10,
    },
    linkBannerButtonText: {
      color: theme.buttonText,
      fontWeight: '800',
      fontSize: 12,
    },
    noticeCard: {
      backgroundColor: theme.alarmMediumBg,
      borderRadius: 16,
      borderWidth: 1,
      borderColor: theme.alarmMediumBorder,
      paddingHorizontal: 14,
      paddingVertical: 12,
    },
    noticeTitle: {
      color: theme.text,
      fontWeight: '800',
      marginBottom: 4,
    },
    main: {
      flex: 1,
    },
    content: {
      paddingHorizontal: 16,
      paddingBottom: 22,
      gap: 12,
    },
    tabBody: {
      flex: 1,
      paddingHorizontal: 16,
    },
    appTitle: {
      color: theme.text,
      fontSize: 28,
      fontWeight: '800',
      letterSpacing: -0.4,
    },
    appSubtitle: {
      color: theme.muted,
      marginTop: 2,
      fontSize: 13,
    },
    card: {
      backgroundColor: theme.card,
      borderRadius: 20,
      padding: 16,
      borderWidth: 1,
      borderColor: theme.cardBorder,
      ...cardShadow,
    },
    heroCard: {
      borderRadius: 20,
      paddingHorizontal: 16,
      paddingVertical: 14,
      borderWidth: 1.5,
      ...cardShadow,
    },
    heroEyebrow: {
      color: theme.muted,
      fontSize: 12,
      fontWeight: '800',
      letterSpacing: 0.8,
      textTransform: 'uppercase',
    },
    heroDivider: {
      height: 1,
      marginVertical: 10,
    },
    sectionTitle: {
      color: theme.text,
      fontSize: 16,
      fontWeight: '700',
      marginBottom: 8,
    },
    helperText: {
      color: theme.muted,
      fontSize: 13,
      lineHeight: 18,
      marginBottom: 8,
    },
    rowBetween: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      gap: 8,
    },
    primaryButton: {
      backgroundColor: theme.button,
      borderRadius: 14,
      paddingVertical: 14,
      alignItems: 'center',
      marginTop: 8,
    },
    primaryButtonFlex: {
      flex: 1,
      backgroundColor: theme.button,
      borderRadius: 14,
      paddingVertical: 12,
      alignItems: 'center',
      justifyContent: 'center',
    },
    connectedButton: {
      backgroundColor: theme.connected,
    },
    disabledButton: {
      opacity: 0.7,
    },
    primaryButtonText: {
      color: theme.buttonText,
      fontWeight: '700',
      fontSize: 15,
    },
    secondaryButton: {
      borderRadius: 14,
      paddingVertical: 12,
      alignItems: 'center',
      borderWidth: 1,
      borderColor: theme.cardBorder,
      backgroundColor: theme.cardAlt,
      marginBottom: 8,
    },
    flexButton: {
      flex: 1,
      marginBottom: 0,
    },
    secondaryButtonText: {
      color: theme.text,
      fontWeight: '700',
    },
    gaugeRow: {
      flexDirection: 'row',
      gap: 12,
    },
    gaugeCard: {
      flex: 1,
      backgroundColor: theme.card,
      borderRadius: 20,
      paddingVertical: 16,
      alignItems: 'center',
      borderWidth: 1,
      borderColor: theme.cardBorder,
      ...cardShadow,
    },
    gaugeWrap: {
      alignItems: 'center',
      justifyContent: 'center',
    },
    gaugeTrack: {
      position: 'absolute',
    },
    gaugeTick: {
      position: 'absolute',
      borderRadius: 3,
      left: '50%',
      top: '50%',
    },
    gaugeTickIdle: {
      backgroundColor: 'transparent',
    },
    gaugeInner: {
      position: 'absolute',
    },
    gaugeCenter: {
      ...StyleSheet.absoluteFill,
      alignItems: 'center',
      justifyContent: 'center',
    },
    gaugeValue: {
      fontSize: 22,
      fontWeight: '800',
    },
    gaugeStatus: {
      marginTop: 2,
      fontSize: 11,
      fontWeight: '700',
      letterSpacing: 0.3,
    },
    gaugeLabel: {
      color: theme.text,
      marginTop: 10,
      fontWeight: '700',
      fontSize: 13,
    },
    ppmValue: {
      fontSize: 40,
      fontWeight: '800',
      letterSpacing: -1,
      marginTop: 6,
    },
    ppmUnit: {
      fontSize: 16,
      fontWeight: '700',
    },
    feltValue: {
      color: theme.text,
      fontSize: 28,
      fontWeight: '800',
    },
    badge: {
      borderRadius: 999,
      paddingHorizontal: 12,
      paddingVertical: 6,
    },
    badgeText: {
      fontWeight: '800',
      letterSpacing: 0.4,
      fontSize: 12,
    },
    alarmTitle: {
      fontSize: 15,
      fontWeight: '800',
      marginBottom: 4,
    },
    alarmBody: {
      color: theme.text,
      fontSize: 13,
      fontWeight: '600',
      lineHeight: 19,
    },
    actionRow: {
      flexDirection: 'row',
      gap: 8,
    },
    modeButton: {
      flex: 1,
      backgroundColor: theme.card,
      borderRadius: 16,
      paddingVertical: 12,
      paddingHorizontal: 8,
      alignItems: 'center',
      borderWidth: 1,
      borderColor: theme.cardBorder,
      ...cardShadow,
    },
    modeButtonActive: {
      borderColor: theme.accentBorder,
      backgroundColor: theme.accentSoft,
    },
    modeButtonText: {
      color: theme.text,
      fontWeight: '700',
      fontSize: 13,
      textAlign: 'center',
    },
    modeButtonHint: {
      color: theme.muted,
      fontSize: 11,
      marginTop: 4,
    },
    scenarioPanel: {
      backgroundColor: theme.card,
      borderRadius: 18,
      borderWidth: 1,
      borderColor: theme.cardBorder,
      paddingHorizontal: 14,
      paddingVertical: 12,
      ...cardShadow,
    },
    scenarioHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
    },
    scenarioTitle: {
      color: theme.text,
      fontWeight: '800',
      fontSize: 14,
    },
    scenarioHint: {
      color: theme.muted,
      fontSize: 12,
      marginTop: 2,
    },
    scenarioChevron: {
      color: theme.muted,
      fontSize: 16,
      fontWeight: '700',
    },
    scenarioChips: {
      flexDirection: 'row',
      gap: 8,
      marginTop: 12,
    },
    scenarioChip: {
      flex: 1,
      borderWidth: 1,
      borderRadius: 999,
      paddingVertical: 9,
      alignItems: 'center',
      backgroundColor: theme.cardAlt,
    },
    scenarioChipText: {
      fontWeight: '800',
      fontSize: 12,
    },
    statsHeader: {
      flexDirection: 'row',
      marginBottom: 6,
    },
    statsRow: {
      flexDirection: 'row',
      paddingVertical: 7,
      borderTopWidth: 1,
      borderTopColor: theme.cardBorder,
    },
    statsLabel: {
      width: 42,
      color: theme.muted,
      fontWeight: '700',
    },
    statsHeadCell: {
      flex: 1,
      color: theme.muted,
      fontSize: 12,
      fontWeight: '700',
      textAlign: 'right',
    },
    statsCell: {
      flex: 1,
      color: theme.text,
      textAlign: 'right',
      fontWeight: '600',
    },
    segmentRow: {
      flexDirection: 'row',
      gap: 8,
      marginBottom: 10,
    },
    segmentButton: {
      flex: 1,
      borderRadius: 12,
      paddingVertical: 8,
      alignItems: 'center',
      backgroundColor: theme.cardAlt,
      borderWidth: 1,
      borderColor: theme.cardBorder,
    },
    segmentButtonActive: {
      backgroundColor: theme.accentSoft,
      borderColor: theme.accentBorder,
    },
    segmentText: {
      color: theme.muted,
      fontWeight: '700',
      fontSize: 12,
    },
    segmentTextActive: {
      color: theme.text,
    },
    chartBox: {
      minHeight: 176,
    },
    chartRow: {
      flexDirection: 'row',
      alignItems: 'stretch',
      gap: 8,
    },
    chartScale: {
      width: 40,
      position: 'relative',
    },
    chartScaleText: {
      color: theme.muted,
      fontSize: 10,
      fontWeight: '700',
      textAlign: 'right',
    },
    chartScaleMax: {
      position: 'absolute',
      top: 0,
      right: 0,
    },
    chartScaleMin: {
      position: 'absolute',
      bottom: 0,
      right: 0,
    },
    chartScaleThreshold: {
      position: 'absolute',
      right: 0,
    },
    chartPlot: {
      flex: 1,
      position: 'relative',
      overflow: 'hidden',
    },
    chartBars: {
      ...StyleSheet.absoluteFill,
      flexDirection: 'row',
      alignItems: 'flex-end',
      gap: 4,
      paddingTop: 2,
    },
    chartBarSlot: {
      flex: 1,
      height: '100%',
      justifyContent: 'flex-end',
    },
    chartBar: {
      width: '100%',
      borderTopLeftRadius: 6,
      borderTopRightRadius: 6,
      borderBottomLeftRadius: 2,
      borderBottomRightRadius: 2,
      minHeight: 3,
    },
    chartBarLatest: {
      opacity: 1,
    },
    chartBarMuted: {
      opacity: 0.78,
    },
    thresholdLine: {
      position: 'absolute',
      left: 0,
      right: 0,
      height: 2,
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      zIndex: 2,
    },
    thresholdDash: {
      width: 7,
      height: 2,
      borderRadius: 1,
      opacity: 0.95,
    },
    chartHint: {
      color: theme.muted,
      fontSize: 12,
      marginTop: 8,
    },
    adviceTitle: {
      fontSize: 16,
      fontWeight: '800',
      marginBottom: 6,
    },
    historyToolbar: {
      paddingTop: 4,
      paddingBottom: 8,
    },
    counterText: {
      color: theme.text,
      fontWeight: '700',
      marginBottom: 10,
    },
    tableHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingVertical: 8,
      paddingRight: 2,
      borderBottomWidth: 1,
      borderBottomColor: theme.cardBorder,
    },
    tableHead: {
      color: theme.muted,
      fontSize: 12,
      fontWeight: '700',
    },
    historyRow: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingVertical: 11,
      paddingRight: 2,
      borderBottomWidth: 1,
      borderBottomColor: theme.cardBorder,
    },
    historyTime: {
      color: theme.muted,
      fontSize: 12,
    },
    historyMetric: {
      color: theme.text,
      fontSize: 13,
    },
    historyPpm: {
      color: theme.text,
      fontWeight: '700',
    },
    colTime: {
      flex: 1.3,
    },
    colMetric: {
      flex: 0.9,
    },
    colPpm: {
      flex: 0.9,
    },
    colBadge: {
      flex: 1,
      alignItems: 'flex-end',
      paddingRight: 6,
    },
    colBadgeHead: {
      textAlign: 'right',
    },
    historyBadge: {
      borderRadius: 999,
      paddingHorizontal: 8,
      paddingVertical: 3,
    },
    rowBadge: {
      fontSize: 11,
      fontWeight: '800',
    },
    emptyPad: {
      paddingTop: 16,
    },
    listPad: {
      paddingBottom: 16,
    },
    statusPill: {
      flexDirection: 'row',
      alignItems: 'center',
      alignSelf: 'flex-start',
      gap: 8,
      borderWidth: 1,
      borderRadius: 999,
      paddingHorizontal: 10,
      paddingVertical: 6,
      marginBottom: 10,
    },
    statusPillText: {
      color: theme.text,
      fontWeight: '700',
      fontSize: 12,
    },
    deviceRow: {
      borderWidth: 1,
      borderColor: theme.cardBorder,
      borderRadius: 14,
      padding: 12,
      marginBottom: 8,
      backgroundColor: theme.cardAlt,
    },
    deviceRowActive: {
      borderColor: theme.accentBorder,
      backgroundColor: theme.accentSoft,
    },
    deviceName: {
      color: theme.text,
      fontWeight: '700',
    },
    deviceAddress: {
      color: theme.muted,
      fontSize: 12,
      marginTop: 2,
    },
    thresholdRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
    },
    stepButton: {
      width: 52,
      height: 52,
      borderRadius: 16,
      backgroundColor: theme.cardAlt,
      borderWidth: 1,
      borderColor: theme.cardBorder,
      alignItems: 'center',
      justifyContent: 'center',
    },
    stepButtonText: {
      color: theme.text,
      fontSize: 26,
      fontWeight: '700',
    },
    thresholdValueBox: {
      flex: 1,
      height: 52,
      borderRadius: 16,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: theme.accentSoft,
    },
    thresholdValue: {
      color: theme.text,
      fontSize: 20,
      fontWeight: '800',
    },
    switchRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      marginBottom: 8,
    },
    switchCopy: {
      flex: 1,
    },
    switchTitle: {
      color: theme.text,
      fontWeight: '700',
      marginBottom: 4,
    },
    themeSwitchRow: {
      flexDirection: 'row',
      gap: 8,
      marginBottom: 12,
    },
    themeOption: {
      flex: 1,
      borderRadius: 14,
      paddingVertical: 11,
      alignItems: 'center',
      borderWidth: 1,
      borderColor: theme.cardBorder,
      backgroundColor: theme.cardAlt,
    },
    themeOptionActive: {
      borderColor: theme.accentBorder,
      backgroundColor: theme.accentSoft,
    },
    themeOptionText: {
      color: theme.muted,
      fontWeight: '700',
    },
    themeOptionTextActive: {
      color: theme.text,
    },
    terminalCard: {
      backgroundColor: theme.card,
      borderRadius: 20,
      padding: 16,
      borderWidth: 1,
      borderColor: theme.cardBorder,
      ...cardShadow,
    },
    terminalBox: {
      backgroundColor: theme.terminalBg,
      borderRadius: 14,
      padding: 12,
      minHeight: 180,
      borderWidth: 1,
      borderColor: theme.terminalBorder,
    },
    terminalLine: {
      color: theme.terminalText,
      fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
      fontSize: 12,
      lineHeight: 18,
    },
    guideRow: {
      flexDirection: 'row',
      gap: 10,
      paddingVertical: 8,
      borderTopWidth: 1,
      borderTopColor: theme.cardBorder,
    },
    guideSwatch: {
      width: 10,
      borderRadius: 6,
    },
    guideCopy: {
      flex: 1,
    },
    guideRange: {
      color: theme.text,
      fontWeight: '700',
      marginBottom: 2,
    },
    guideBody: {
      color: theme.text,
      lineHeight: 21,
      marginBottom: 10,
    },
    guideMeta: {
      color: theme.muted,
      marginBottom: 4,
    },
    tipRow: {
      flexDirection: 'row',
      gap: 10,
      paddingVertical: 8,
      borderTopWidth: 1,
      borderTopColor: theme.cardBorder,
    },
    tipIndex: {
      width: 22,
      height: 22,
      borderRadius: 11,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: theme.accentSoft,
      marginTop: 1,
    },
    tipIndexText: {
      color: theme.text,
      fontSize: 11,
      fontWeight: '800',
    },
    tipText: {
      flex: 1,
      color: theme.text,
      fontSize: 13,
      lineHeight: 19,
    },
    tabBar: {
      flexDirection: 'row',
      backgroundColor: theme.tabBar,
      borderTopWidth: 1,
      borderTopColor: theme.cardBorder,
      paddingTop: 6,
      paddingHorizontal: 8,
      gap: 6,
      ...cardShadow,
    },
    tabItem: {
      flex: 1,
      alignItems: 'center',
      paddingVertical: 8,
      borderRadius: 14,
    },
    tabItemActive: {
      backgroundColor: theme.tabActive,
    },
    tabIndicator: {
      width: 18,
      height: 3,
      borderRadius: 2,
      backgroundColor: theme.button,
      marginBottom: 5,
    },
    tabIndicatorSpacer: {
      width: 18,
      height: 3,
      marginBottom: 5,
    },
    tabLabel: {
      color: theme.muted,
      fontWeight: '800',
      fontSize: 13,
    },
    tabLabelActive: {
      color: theme.text,
    },
    tabHint: {
      color: theme.muted,
      fontSize: 10,
      marginTop: 2,
    },
    tabHintActive: {
      color: theme.muted,
    },
  });
}

export default App;
