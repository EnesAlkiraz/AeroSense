/**
 * AeroSense — Hava kalitesi ve ortam izleme
 *
 * @format
 */

import notifee, {AndroidImportance} from '@notifee/react-native';
import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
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
  BluetoothEventSubscription,
} from 'react-native-bluetooth-classic';
import {SafeAreaProvider, useSafeAreaInsets} from 'react-native-safe-area-context';

const DEMO_MODU = true;

type MonitorMode = 'car' | 'home';
type AirQualityLevel = 'safe' | 'medium' | 'danger';
type TabKey = 'panel' | 'history' | 'device' | 'guide';
type TrendMetric = 'ppm' | 'temperature' | 'humidity';
type HistoryFilter = 'all' | 'alerts';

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

const COLORS = {
  background: '#0B1120',
  card: '#131C31',
  cardAlt: '#0F172A',
  cardBorder: '#1E2A44',
  text: '#F8FAFC',
  muted: '#94A3B8',
  temperature: '#F97316',
  humidity: '#38BDF8',
  ppm: '#A78BFA',
  safe: '#10B981',
  medium: '#F59E0B',
  danger: '#EF4444',
  connected: '#16A34A',
  idle: '#64748B',
  button: '#1D4ED8',
  simulationBorder: '#64748B',
  tabBar: '#0A1220',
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
const DEMO_INTERVAL_MS = 2200;
const GAS_ALERT_CHANNEL_ID = 'gas-alert';
const GAS_ALERT_NOTIFICATION_ID = 'gas-alert-notification';
const INITIAL_TEMPERATURE = 24.5;
const INITIAL_HUMIDITY = 48;
const INITIAL_PPM = 75;

const TABS: {key: TabKey; label: string; hint: string}[] = [
  {key: 'panel', label: 'Panel', hint: 'İzleme'},
  {key: 'history', label: 'Geçmiş', hint: 'Kayıtlar'},
  {key: 'device', label: 'Cihaz', hint: 'HC-05'},
  {key: 'guide', label: 'Rehber', hint: 'Bilgi'},
];

const PPM_GUIDE = [
  {range: '0 – 150', label: 'İyi', detail: 'Temiz / kabul edilebilir iç ortam havası', color: COLORS.safe},
  {range: '151 – 250', label: 'Orta', detail: 'Havalandırma önerilir', color: COLORS.medium},
  {range: '251 – 400', label: 'Riskli', detail: 'Hassas kişiler etkilenebilir', color: '#FB923C'},
  {range: '400+', label: 'Tehlikeli', detail: 'Ortamı derhal havalandırın', color: COLORS.danger},
];

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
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
  color: string;
} {
  if (level === 'danger') {
    return {label: 'TEHLİKELİ', color: COLORS.danger};
  }
  if (level === 'medium') {
    return {label: 'ORTA', color: COLORS.medium};
  }
  return {label: 'İYİ', color: COLORS.safe};
}

function parseSensorLine(raw: string): {
  temperature: number;
  humidity: number;
  ppm: number;
} | null {
  const parts = raw.trim().split(',');
  if (parts.length < 3) {
    return null;
  }

  const temperature = Number.parseFloat(parts[0]);
  const humidity = Number.parseFloat(parts[1]);
  const ppm = Number.parseFloat(parts[2]);

  if (
    Number.isNaN(temperature) ||
    Number.isNaN(humidity) ||
    Number.isNaN(ppm)
  ) {
    return null;
  }

  return {temperature, humidity, ppm};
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
  return {min: 0, max: 0, sum: 0, count: 0};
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
    return {min: value, max: value, sum: value, count: 1};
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
    (humidity / 100) * 6.105 * Math.exp((17.27 * temperature) / (237.7 + temperature));
  return temperature + 0.33 * vapor - 4;
}

function getComfortMeta(
  temperature: number,
  humidity: number,
): {felt: number; label: 'İdeal' | 'Kuru' | 'Bunaltıcı' | 'Serin'; color: string} {
  const felt = apparentTemperature(temperature, humidity);

  if (humidity < 35) {
    return {felt, label: 'Kuru', color: COLORS.medium};
  }
  if (felt < 18 || temperature < 18) {
    return {felt, label: 'Serin', color: COLORS.humidity};
  }
  if (felt >= 27 || (temperature >= 26 && humidity >= 65) || humidity > 70) {
    return {felt, label: 'Bunaltıcı', color: COLORS.temperature};
  }
  return {felt, label: 'İdeal', color: COLORS.safe};
}

function getAdvice(
  mode: MonitorMode,
  temperature: number,
  humidity: number,
  ppm: number,
  threshold: number,
): {title: string; body: string; color: string} {
  const level = getAirQualityLevel(ppm, threshold);

  if (level === 'danger') {
    return {
      title: mode === 'car' ? 'Dış hava sirkülasyonunu açın' : 'Ortamı hemen havalandırın',
      body:
        mode === 'car'
          ? `Araç içi gaz ${ppm.toFixed(0)} PPM ile ${threshold} PPM sınırını aştı. Camları kısa süre aralayın ve dış hava girişini açın.`
          : `Gaz değeri ${ppm.toFixed(0)} PPM ile ${threshold} PPM sınırını aştı. Pencereleri açın, kaynağı kontrol edin ve ortamdan uzaklaşın.`,
      color: COLORS.danger,
    };
  }

  if (humidity < 35) {
    return {
      title: 'Kuru hava uyarısı',
      body: `Nem %${humidity.toFixed(0)} seviyesinde. Boğaz ve cilt kuruluğunu azaltmak için ortamı nemlendirin.`,
      color: COLORS.medium,
    };
  }

  if (humidity > 70) {
    return {
      title: 'Yüksek nem',
      body: `Nem %${humidity.toFixed(0)}. Küf riskini azaltmak için kısa süreli havalandırma yapın.`,
      color: COLORS.humidity,
    };
  }

  if (temperature > 28) {
    return {
      title: 'Ortam sıcak',
      body: `${temperature.toFixed(1)} °C ölçüldü. Serinletme veya taze hava dolaşımı konforu artırır.`,
      color: COLORS.temperature,
    };
  }

  if (level === 'medium') {
    return {
      title: 'Havalandırma önerilir',
      body:
        mode === 'car'
          ? 'Araç içi PPM yükseliyor. İç sirkülasyonu kapatıp dış hava alın.'
          : 'PPM orta seviyede. Pencereyi aralayarak hava değişimi sağlayın.',
      color: COLORS.medium,
    };
  }

  return {
    title: 'Ortam dengeli',
    body: `${MODE_LABELS[mode]} aktif. Sıcaklık, nem ve gaz değerleri izleme aralığında.`,
    color: COLORS.safe,
  };
}

function nextDemoValue(
  current: number,
  min: number,
  max: number,
  spread: number,
): number {
  return clamp(current + (Math.random() - 0.5) * spread, min, max);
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
      body: `Gaz değeri ${ppm.toFixed(0)} PPM ile ${threshold} PPM sınırını aştı. Ortamı havalandırın.`,
      android: {
        channelId: GAS_ALERT_CHANNEL_ID,
        importance: AndroidImportance.HIGH,
        pressAction: {id: 'default'},
        smallIcon: 'ic_launcher',
      },
    });
  } catch {
    // Bildirim gönderilemezse arayüz alarmı yine görünür kalır.
  }
}

function CircularGauge({
  label,
  value,
  max,
  color,
  displayValue,
}: {
  label: string;
  value: number;
  max: number;
  color: string;
  displayValue: string;
}) {
  const size = 132;
  const ticks = 36;
  const progress = clamp(value / max, 0, 1);
  const activeTicks = Math.round(progress * ticks);

  return (
    <View style={styles.gaugeCard}>
      <View style={[styles.gaugeWrap, {width: size, height: size}]}>
        {Array.from({length: ticks}, (_, index) => {
          const angle = (index / ticks) * 360 - 90;
          const on = index < activeTicks;
          return (
            <View
              key={`${label}-${index}`}
              style={[
                styles.gaugeTick,
                on ? {backgroundColor: color} : styles.gaugeTickIdle,
                {
                  transform: [
                    {rotate: `${angle}deg`},
                    {translateY: -(size / 2 - 10)},
                  ],
                },
              ]}
            />
          );
        })}
        <View style={styles.gaugeCenter}>
          <Text style={[styles.gaugeValue, {color}]}>{displayValue}</Text>
        </View>
      </View>
      <Text style={styles.gaugeLabel}>{label}</Text>
    </View>
  );
}

function TrendChart({
  readings,
  metric,
  threshold,
}: {
  readings: SensorReading[];
  metric: TrendMetric;
  threshold: number;
}) {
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
  const peak = Math.max(reference * 1.15, ...values, 1);
  const barColor =
    metric === 'ppm'
      ? COLORS.ppm
      : metric === 'temperature'
        ? COLORS.temperature
        : COLORS.humidity;
  const lineBottom = `${clamp((reference / peak) * 100, 4, 96)}%` as const;

  return (
    <View style={styles.chartBox}>
      {chronological.length === 0 ? (
        <Text style={styles.helperText}>Grafik için ölçüm bekleniyor.</Text>
      ) : (
        <View style={styles.chartPlot}>
          <View style={styles.chartBars}>
            {values.map((value, index) => {
              const height = `${clamp((value / peak) * 100, 4, 100)}%` as const;
              const overLimit = metric === 'ppm' && value > threshold;
              return (
                <View key={`${metric}-${index}`} style={styles.chartBarSlot}>
                  <View
                    style={[
                      styles.chartBar,
                      {
                        height,
                        backgroundColor: overLimit ? COLORS.danger : barColor,
                      },
                    ]}
                  />
                </View>
              );
            })}
          </View>
          <View style={[styles.thresholdLine, {bottom: lineBottom}]}>
            {Array.from({length: 18}, (_, index) => (
              <View key={`dash-${index}`} style={styles.thresholdDash} />
            ))}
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
}

function App() {
  return (
    <SafeAreaProvider>
      <StatusBar barStyle="light-content" />
      <AppContent />
    </SafeAreaProvider>
  );
}

function AppContent() {
  const insets = useSafeAreaInsets();
  const pulse = useRef(new Animated.Value(1)).current;
  const [activeTab, setActiveTab] = useState<TabKey>('panel');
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

  const deviceRef = useRef<BluetoothDevice | null>(null);
  const readSubscriptionRef = useRef<BluetoothEventSubscription | null>(null);
  const disconnectSubscriptionRef = useRef<BluetoothEventSubscription | null>(
    null,
  );
  const serialBufferRef = useRef('');
  const thresholdRef = useRef(DEFAULT_THRESHOLDS.car);
  const alertSentRef = useRef(false);
  const alertsEnabledRef = useRef(true);
  const mutedUntilRef = useRef(0);
  const demoTargetPpmRef = useRef<number | null>(null);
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
  const advice = useMemo(
    () => getAdvice(mode, temperature, humidity, ppm, threshold),
    [mode, temperature, humidity, ppm, threshold],
  );
  const muted = mutedUntil > nowTick;
  const live =
    lastUpdated !== null && nowTick - lastUpdated.getTime() < 8000;
  const statusColor =
    airQuality === 'danger' ? COLORS.danger : live ? COLORS.safe : COLORS.idle;
  const statusLabel =
    airQuality === 'danger'
      ? 'ALARM'
      : connected
        ? 'BAĞLI'
        : DEMO_MODU
          ? 'DEMO'
          : 'BEKLEME';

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
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, {
          toValue: 0.25,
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
  }, [pulse]);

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

  const pushSerialLine = useCallback((rawLine: string) => {
    const stamp = formatClock(new Date());
    const packet: SerialPacket = {
      id: `${Date.now()}-${Math.random().toString(16).slice(2)}`,
      line: `[${stamp}] RX: ${rawLine.trim()}`,
    };
    setSerialLog(current => [packet, ...current].slice(0, SERIAL_LIMIT));
  }, []);

  const applyReading = useCallback(
    (nextTemperature: number, nextHumidity: number, nextPpm: number) => {
      const activeThreshold = thresholdRef.current;
      const level = getAirQualityLevel(nextPpm, activeThreshold);
      readingRef.current = {
        temperature: nextTemperature,
        humidity: nextHumidity,
        ppm: nextPpm,
      };
      setTemperature(nextTemperature);
      setHumidity(nextHumidity);
      setPpm(nextPpm);
      setLastUpdated(new Date());
      setStats(current => ({
        temperature: updateMetric(current.temperature, nextTemperature),
        humidity: updateMetric(current.humidity, nextHumidity),
        ppm: updateMetric(current.ppm, nextPpm),
      }));
      setHistory(current => {
        const entry: SensorReading = {
          id: `${Date.now()}-${Math.random().toString(16).slice(2)}`,
          timestamp: new Date(),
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
    [evaluateAlarm],
  );

  const handleIncomingChunk = useCallback(
    (chunk: string) => {
      serialBufferRef.current += chunk;
      const lines = serialBufferRef.current.split(/\r?\n/);
      serialBufferRef.current = lines.pop() ?? '';

      lines.forEach(line => {
        const parsed = parseSensorLine(line);
        if (parsed) {
          pushSerialLine(line);
          applyReading(parsed.temperature, parsed.humidity, parsed.ppm);
        }
      });

      const leftover = parseSensorLine(serialBufferRef.current);
      if (leftover && serialBufferRef.current.includes(',')) {
        pushSerialLine(serialBufferRef.current);
        applyReading(leftover.temperature, leftover.humidity, leftover.ppm);
        serialBufferRef.current = '';
      }
    },
    [applyReading, pushSerialLine],
  );

  const emitDemoPacket = useCallback(() => {
    const current = readingRef.current;
    const nextTemperature = nextDemoValue(current.temperature, 18, 32, 0.5);
    const nextHumidity = nextDemoValue(current.humidity, 28, 72, 1.6);
    const targetPpm = demoTargetPpmRef.current;
    const nextPpm =
      targetPpm === null
        ? nextDemoValue(current.ppm, 55, 145, 10)
        : clamp(targetPpm + (Math.random() - 0.5) * 4, 40, 500);
    handleIncomingChunk(
      `${nextTemperature.toFixed(1)},${nextHumidity.toFixed(0)},${nextPpm.toFixed(0)}\n`,
    );
  }, [handleIncomingChunk]);

  const clearBluetoothSubscriptions = useCallback(() => {
    readSubscriptionRef.current?.remove();
    disconnectSubscriptionRef.current?.remove();
    readSubscriptionRef.current = null;
    disconnectSubscriptionRef.current = null;
  }, []);

  const disconnectDevice = useCallback(async () => {
    const device = deviceRef.current;
    clearBluetoothSubscriptions();
    serialBufferRef.current = '';
    deviceRef.current = null;
    setConnected(false);
    setConnectedName(null);

    if (!device) {
      return;
    }

    try {
      await device.disconnect();
    } catch {
      // Cihaz zaten kopmuş olabilir.
    }
  }, [clearBluetoothSubscriptions]);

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

  const connectToSelectedDevice = useCallback(async () => {
    if (connecting) {
      return;
    }

    setConnecting(true);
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
      const selected =
        devices.find(device => device.address === selectedAddress) ??
        devices.find(device => (device.name ?? '').includes('HC-05'));

      if (!selected) {
        Alert.alert(
          'HC-05 Bulunamadı',
          'Eşleşmiş cihazlar arasında adı HC-05 içeren bir cihaz yok. Lütfen önce HC-05 modülünü telefonunuzla eşleştirin.',
        );
        return;
      }

      const alreadyConnected = await selected.isConnected();
      if (!alreadyConnected) {
        const didConnect = await selected.connect({delimiter: '\n'});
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
      readSubscriptionRef.current = selected.onDataReceived(event => {
        handleIncomingChunk(event.data);
      });
      disconnectSubscriptionRef.current = RNBluetoothClassic.onDeviceDisconnected(
        () => {
          clearBluetoothSubscriptions();
          deviceRef.current = null;
          setConnected(false);
          setConnectedName(null);
        },
      );
      setSelectedAddress(selected.address);
      setConnectedName(selected.name || selected.address);
      setConnected(true);
    } catch {
      Alert.alert(
        'Bağlantı Hatası',
        'HC-05 bağlantısı sırasında bir sorun oluştu. Bluetooth izinlerini ve eşleşmeyi kontrol edin.',
      );
    } finally {
      setConnecting(false);
    }
  }, [
    clearBluetoothSubscriptions,
    connecting,
    handleIncomingChunk,
    selectedAddress,
  ]);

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
      evaluateAlarm(readingRef.current.ppm).catch(() => undefined);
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
      setThresholds(current => ({...current, [mode]: nextValue}));
      evaluateAlarm(readingRef.current.ppm).catch(() => undefined);
    },
    [evaluateAlarm, mode, thresholds],
  );

  const applySimulation = useCallback(
    (nextPpm: number) => {
      demoTargetPpmRef.current = nextPpm;
      handleIncomingChunk(
        `${readingRef.current.temperature.toFixed(1)},${readingRef.current.humidity.toFixed(0)},${nextPpm.toFixed(0)}\n`,
      );
    },
    [handleIncomingChunk],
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
    setStats({
      temperature: updateMetric(createEmptyMetric(), readingRef.current.temperature),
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
      `Sıcaklık  min ${stats.temperature.min.toFixed(1)} / max ${stats.temperature.max.toFixed(1)} / ort ${avgTemp} °C`,
      `Nem       min ${stats.humidity.min.toFixed(0)} / max ${stats.humidity.max.toFixed(0)} / ort ${avgHum} %`,
      `PPM       min ${stats.ppm.min.toFixed(0)} / max ${stats.ppm.max.toFixed(0)} / ort ${avgPpm}`,
      `Son ölçüm: ${temperature.toFixed(1)} °C · %${humidity.toFixed(0)} · ${ppm.toFixed(0)} PPM`,
    ].join('\n');

    try {
      await Share.share({message, title: 'AeroSense Özeti'});
    } catch {
      Alert.alert('Paylaşım', 'Özet paylaşılamadı.');
    }
  }, [
    alarmEvents,
    history.length,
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
      disconnectDevice().catch(() => undefined);
    };
  }, [disconnectDevice, refreshBondedDevices]);

  useEffect(() => {
    if (!DEMO_MODU || connected) {
      return;
    }
    emitDemoPacket();
    const timer = setInterval(() => {
      emitDemoPacket();
    }, DEMO_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [connected, emitDemoPacket]);

  const mediumSimulationPpm = Math.round(threshold * 0.8);
  const alarmCardStyle =
    airQuality === 'danger'
      ? styles.alarmDanger
      : airQuality === 'medium'
        ? styles.alarmMedium
        : styles.alarmSafe;
  const alarmTitle =
    airQuality === 'danger'
      ? 'TEHLİKELİ GAZ ALGILANDI!'
      : airQuality === 'medium'
        ? 'DİKKAT / HAVALANDIRMA ÖNERİLİR'
        : 'GÜVENLİ / ALARM PASİF';
  const alarmBody =
    airQuality === 'danger'
      ? muted
        ? 'Sınır aşıldı. Uyarı geçici olarak susturuldu; ortamı havalandırın.'
        : 'GAZ SINIRI AŞILDI! ORTAMI HAVALANDIRIN'
      : airQuality === 'medium'
        ? 'Gaz değeri yükseliyor. Ortamı havalandırmanız önerilir.'
        : 'Değerler güvenli aralıkta. Alarm yalnızca tehlike sınırında tetiklenir.';

  const renderPanel = () => (
    <ScrollView
      contentContainerStyle={styles.content}
      showsVerticalScrollIndicator={false}>
      <View style={styles.gaugeRow}>
        <CircularGauge
          label="Sıcaklık"
          value={temperature}
          max={50}
          color={COLORS.temperature}
          displayValue={`${temperature.toFixed(1)}°`}
        />
        <CircularGauge
          label="Nem"
          value={humidity}
          max={100}
          color={COLORS.humidity}
          displayValue={`%${humidity.toFixed(0)}`}
        />
      </View>

      <View style={styles.card}>
        <View style={styles.rowBetween}>
          <Text style={styles.sectionTitle}>Hava Kalitesi</Text>
          <View
            style={[styles.badge, {backgroundColor: `${airQualityMeta.color}22`}]}>
            <Text style={[styles.badgeText, {color: airQualityMeta.color}]}>
              {airQualityMeta.label}
            </Text>
          </View>
        </View>
        <Text style={[styles.ppmValue, {color: airQualityMeta.color}]}>
          {ppm.toFixed(0)} PPM
        </Text>
        <Text style={styles.helperText}>
          Aktif mod: {MODE_LABELS[mode]} · Sınır: {threshold} PPM
        </Text>
      </View>

      <View style={[styles.card, styles.alarmCard, alarmCardStyle]}>
        <Text style={styles.sectionTitle}>Kritik Durum & Alarm</Text>
        <Text style={[styles.alarmTitle, {color: airQualityMeta.color}]}>
          {alarmTitle}
        </Text>
        <Text style={styles.alarmBody}>{alarmBody}</Text>
      </View>

      <View style={styles.card}>
        <Text style={styles.sectionTitle}>Hissedilen Sıcaklık & Konfor</Text>
        <View style={styles.rowBetween}>
          <View>
            <Text style={styles.feltValue}>{comfort.felt.toFixed(1)} °C</Text>
            <Text style={styles.helperText}>
              {temperature.toFixed(1)} °C ve %{humidity.toFixed(0)} neme göre
            </Text>
          </View>
          <View style={[styles.badge, {backgroundColor: `${comfort.color}22`}]}>
            <Text style={[styles.badgeText, {color: comfort.color}]}>
              {comfort.label}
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
          <Text style={[styles.statsLabel, {color: COLORS.temperature}]}>Sıc</Text>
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
          <Text style={[styles.statsLabel, {color: COLORS.humidity}]}>Nem</Text>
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
          <Text style={[styles.statsLabel, {color: COLORS.ppm}]}>PPM</Text>
          <Text style={styles.statsCell}>
            {stats.ppm.count ? stats.ppm.min.toFixed(0) : '—'}
          </Text>
          <Text style={styles.statsCell}>
            {stats.ppm.count ? stats.ppm.max.toFixed(0) : '—'}
          </Text>
          <Text style={styles.statsCell}>{formatMetricAverage(stats.ppm, 0)}</Text>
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
              ]}>
              <Text
                style={[
                  styles.segmentText,
                  trendMetric === key && styles.segmentTextActive,
                ]}>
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

      <View style={[styles.card, {borderColor: `${advice.color}66`}]}>
        <Text style={styles.sectionTitle}>Akıllı Durum Önerisi</Text>
        <Text style={[styles.adviceTitle, {color: advice.color}]}>
          {advice.title}
        </Text>
        <Text style={styles.helperText}>{advice.body}</Text>
      </View>

      <View style={styles.actionRow}>
        <Pressable
          onPress={() => changeMode('car')}
          style={[styles.modeButton, mode === 'car' && styles.modeButtonActive]}>
          <Text style={styles.modeButtonText}>Araç İçi Modu</Text>
          <Text style={styles.modeButtonHint}>{thresholds.car} PPM</Text>
        </Pressable>
        <Pressable
          onPress={() => changeMode('home')}
          style={[
            styles.modeButton,
            mode === 'home' && styles.modeButtonActive,
          ]}>
          <Text style={styles.modeButtonText}>Ev Modu</Text>
          <Text style={styles.modeButtonHint}>{thresholds.home} PPM</Text>
        </Pressable>
      </View>

      {DEMO_MODU ? (
        <View style={styles.simulationPanel}>
          <Text style={styles.sectionTitle}>Simülasyon / Test</Text>
          <Text style={styles.helperText}>
            DEMO_MODU açık. PPM senaryolarını buradan deneyebilirsiniz.
          </Text>
          <View style={styles.simulationRow}>
            <Pressable
              onPress={() => applySimulation(75)}
              style={[styles.simButton, {borderColor: COLORS.safe}]}>
              <Text style={styles.simButtonText}>75 PPM (İyi)</Text>
            </Pressable>
            <Pressable
              onPress={() => applySimulation(mediumSimulationPpm)}
              style={[styles.simButton, {borderColor: COLORS.medium}]}>
              <Text style={styles.simButtonText}>Orta Seviye</Text>
            </Pressable>
            <Pressable
              onPress={() => applySimulation(320)}
              style={[styles.simButton, {borderColor: COLORS.danger}]}>
              <Text style={styles.simButtonText}>320 PPM (Alarm)</Text>
            </Pressable>
          </View>
        </View>
      ) : null}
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
            ]}>
            <Text
              style={[
                styles.segmentText,
                historyFilter === 'all' && styles.segmentTextActive,
              ]}>
              Tümü
            </Text>
          </Pressable>
          <Pressable
            onPress={() => setHistoryFilter('alerts')}
            style={[
              styles.segmentButton,
              historyFilter === 'alerts' && styles.segmentButtonActive,
            ]}>
            <Text
              style={[
                styles.segmentText,
                historyFilter === 'alerts' && styles.segmentTextActive,
              ]}>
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
            style={[styles.secondaryButton, styles.flexButton]}>
            <Text style={styles.secondaryButtonText}>Geçmişi Temizle</Text>
          </Pressable>
          <Pressable
            onPress={() => shareSummary().catch(() => undefined)}
            style={styles.primaryButtonFlex}>
            <Text style={styles.primaryButtonText}>Özeti Paylaş</Text>
          </Pressable>
        </View>
      </View>

      <View style={styles.tableHeader}>
        <Text style={[styles.tableHead, styles.colTime]}>Saat</Text>
        <Text style={[styles.tableHead, styles.colMetric]}>Sıc</Text>
        <Text style={[styles.tableHead, styles.colMetric]}>Nem</Text>
        <Text style={[styles.tableHead, styles.colPpm]}>PPM</Text>
        <Text style={[styles.tableHead, styles.colBadge]}>Durum</Text>
      </View>

      {filteredHistory.length === 0 ? (
        <Text style={[styles.helperText, styles.emptyPad]}>
          {historyFilter === 'alerts'
            ? 'Uyarı kaydı yok.'
            : 'Henüz kayıtlı ölçüm yok.'}
        </Text>
      ) : (
        <FlatList
          data={filteredHistory}
          keyExtractor={item => item.id}
          contentContainerStyle={styles.listPad}
          renderItem={({item}) => {
            const meta = getAirQualityMeta(item.level);
            return (
              <View style={styles.historyRow}>
                <Text style={[styles.historyTime, styles.colTime]}>
                  {formatClock(item.timestamp)}
                </Text>
                <Text style={[styles.historyMetric, styles.colMetric]}>
                  {item.temperature.toFixed(1)}°
                </Text>
                <Text style={[styles.historyMetric, styles.colMetric]}>
                  %{item.humidity.toFixed(0)}
                </Text>
                <Text style={[styles.historyPpm, styles.colPpm]}>
                  {item.ppm.toFixed(0)}
                </Text>
                <View style={styles.colBadge}>
                  <Text style={[styles.rowBadge, {color: meta.color}]}>
                    {meta.label}
                  </Text>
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
      showsVerticalScrollIndicator={false}>
      <View style={styles.card}>
        <Text style={styles.sectionTitle}>HC-05 Bağlantısı</Text>
        <Text style={styles.helperText}>
          {connected
            ? `${connectedName ?? 'HC-05'} bağlı. Arduino verisi: sicaklik,nem,gaz`
            : DEMO_MODU
              ? 'DEMO_MODU açık. İsterseniz eşleşmiş HC-05 cihazına da bağlanabilirsiniz.'
              : 'Eşleşmiş HC-05 cihazını seçip bağlanın.'}
        </Text>
        <View
          style={[
            styles.statusPill,
            {borderColor: connected ? COLORS.connected : COLORS.idle},
          ]}>
          <View
            style={[
              styles.statusDotSmall,
              {backgroundColor: connected ? COLORS.connected : COLORS.idle},
            ]}
          />
          <Text style={styles.statusPillText}>
            {connected ? 'Bağlı' : 'Bağlı değil'}
          </Text>
        </View>
        <Pressable
          onPress={() => refreshBondedDevices().catch(() => undefined)}
          style={styles.secondaryButton}>
          <Text style={styles.secondaryButtonText}>Eşleşmiş Cihazları Yenile</Text>
        </Pressable>
        {bondedDevices.length === 0 ? (
          <Text style={styles.helperText}>
            Listelenecek eşleşmiş cihaz yok. HC-05’i telefon ayarlarından eşleştirin.
          </Text>
        ) : (
          bondedDevices.map(device => {
            const selected = device.address === selectedAddress;
            return (
              <Pressable
                key={device.address}
                onPress={() => setSelectedAddress(device.address)}
                style={[styles.deviceRow, selected && styles.deviceRowActive]}>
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
          ]}>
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
          {MODE_LABELS[mode]} için sınırı 10 PPM adımlarla 50–500 arasında ayarlayın.
        </Text>
        <View style={styles.thresholdRow}>
          <Pressable
            onPress={() => adjustThreshold(-THRESHOLD_STEP)}
            style={styles.stepButton}>
            <Text style={styles.stepButtonText}>−</Text>
          </Pressable>
          <View style={styles.thresholdValueBox}>
            <Text style={styles.thresholdValue}>{threshold} PPM</Text>
          </View>
          <Pressable
            onPress={() => adjustThreshold(THRESHOLD_STEP)}
            style={styles.stepButton}>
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
            trackColor={{false: '#334155', true: '#065F46'}}
            thumbColor={alertsEnabled ? '#34D399' : '#94A3B8'}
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
        <Text style={styles.helperText}>Son 15 ham paket · sicaklik,nem,gaz</Text>
        <View style={styles.terminalBox}>
          {serialLog.length === 0 ? (
            <Text style={styles.terminalLine}>RX bekleniyor...</Text>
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
      showsVerticalScrollIndicator={false}>
      <View style={styles.card}>
        <Text style={styles.sectionTitle}>MQ-135 PPM Aralıkları</Text>
        {PPM_GUIDE.map(row => (
          <View key={row.range} style={styles.guideRow}>
            <View style={[styles.guideSwatch, {backgroundColor: row.color}]} />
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
        <Text style={styles.sectionTitle}>Sistem Bilgisi</Text>
        <Text style={styles.guideBody}>
          AeroSense; Arduino UNO R3 üzerinde DHT11 sıcaklık/nem sensörü, MQ-135
          hava kalitesi sensörü ve HC-05 Bluetooth modülü ile çalışan bir ortam
          izleme sistemidir. Arduino her satırda sicaklik,nem,gaz biçiminde veri
          gönderir. Uygulama bu paketi ayrıştırır, araç içi ve ev eşiklerine göre
          alarm üretir.
        </Text>
        <Text style={styles.guideMeta}>Varsayılan eşikler: Araç 150 PPM · Ev 250 PPM</Text>
        <Text style={styles.guideMeta}>
          DEMO_MODU {DEMO_MODU ? 'açık' : 'kapalı'} · Bluetooth Classic HC-05
        </Text>
      </View>
    </ScrollView>
  );

  return (
    <View style={[styles.screen, {paddingTop: insets.top + 8}]}>
      <View style={styles.header}>
        <View>
          <Text style={styles.appTitle}>AeroSense</Text>
          <Text style={styles.appSubtitle}>Hava kalitesi ve ortam izleme</Text>
        </View>
        <View style={styles.headerRight}>
          <View style={styles.statusRow}>
            <Animated.View
              style={[
                styles.statusDot,
                {backgroundColor: statusColor, opacity: pulse},
              ]}
            />
            <Text style={[styles.statusLabel, {color: statusColor}]}>
              {statusLabel}
            </Text>
          </View>
          <Text style={styles.lastUpdate}>
            Son güncelleme: {lastUpdated ? formatClock(lastUpdated) : '--:--:--'}
          </Text>
        </View>
      </View>

      <View style={styles.main}>
        {activeTab === 'panel'
          ? renderPanel()
          : activeTab === 'history'
            ? renderHistory()
            : activeTab === 'device'
              ? renderDevice()
              : renderGuide()}
      </View>

      <View style={[styles.tabBar, {paddingBottom: Math.max(insets.bottom, 10)}]}>
        {TABS.map(tab => {
          const active = activeTab === tab.key;
          return (
            <Pressable
              key={tab.key}
              onPress={() => setActiveTab(tab.key)}
              style={[styles.tabItem, active && styles.tabItemActive]}>
              <Text style={[styles.tabLabel, active && styles.tabLabelActive]}>
                {tab.label}
              </Text>
              <Text style={styles.tabHint}>{tab.hint}</Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: COLORS.background,
  },
  header: {
    paddingHorizontal: 16,
    paddingBottom: 10,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: 12,
  },
  headerRight: {
    alignItems: 'flex-end',
    paddingTop: 4,
  },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  statusDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
  },
  statusDotSmall: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  statusLabel: {
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.6,
  },
  lastUpdate: {
    color: COLORS.muted,
    fontSize: 11,
    marginTop: 4,
  },
  main: {
    flex: 1,
  },
  content: {
    paddingHorizontal: 16,
    paddingBottom: 20,
    gap: 12,
  },
  tabBody: {
    flex: 1,
    paddingHorizontal: 16,
  },
  appTitle: {
    color: COLORS.text,
    fontSize: 28,
    fontWeight: '800',
  },
  appSubtitle: {
    color: COLORS.muted,
    marginTop: 2,
  },
  card: {
    backgroundColor: COLORS.card,
    borderRadius: 18,
    padding: 16,
    borderWidth: 1,
    borderColor: COLORS.cardBorder,
  },
  sectionTitle: {
    color: COLORS.text,
    fontSize: 17,
    fontWeight: '700',
    marginBottom: 8,
  },
  helperText: {
    color: COLORS.muted,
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
    backgroundColor: COLORS.button,
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: 'center',
    marginTop: 8,
  },
  primaryButtonFlex: {
    flex: 1,
    backgroundColor: COLORS.button,
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: 'center',
  },
  connectedButton: {
    backgroundColor: COLORS.connected,
  },
  disabledButton: {
    opacity: 0.7,
  },
  primaryButtonText: {
    color: COLORS.text,
    fontWeight: '700',
    fontSize: 15,
  },
  secondaryButton: {
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: COLORS.cardBorder,
    backgroundColor: COLORS.cardAlt,
    marginBottom: 8,
  },
  flexButton: {
    flex: 1,
  },
  secondaryButtonText: {
    color: COLORS.text,
    fontWeight: '700',
  },
  gaugeRow: {
    flexDirection: 'row',
    gap: 12,
  },
  gaugeCard: {
    flex: 1,
    backgroundColor: COLORS.card,
    borderRadius: 18,
    paddingVertical: 14,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: COLORS.cardBorder,
  },
  gaugeWrap: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  gaugeTick: {
    position: 'absolute',
    width: 3,
    height: 11,
    borderRadius: 2,
    left: '50%',
    top: '50%',
    marginLeft: -1.5,
    marginTop: -5.5,
  },
  gaugeTickIdle: {
    backgroundColor: '#243049',
  },
  gaugeCenter: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  gaugeValue: {
    fontSize: 20,
    fontWeight: '800',
  },
  gaugeLabel: {
    color: COLORS.text,
    marginTop: 8,
    fontWeight: '600',
  },
  ppmValue: {
    fontSize: 42,
    fontWeight: '800',
    marginBottom: 6,
  },
  feltValue: {
    color: COLORS.text,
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
  alarmCard: {
    borderWidth: 1,
  },
  alarmSafe: {
    backgroundColor: '#10261F',
    borderColor: '#145C45',
  },
  alarmMedium: {
    backgroundColor: '#2A210F',
    borderColor: '#8A5A12',
  },
  alarmDanger: {
    backgroundColor: '#3F1212',
    borderColor: '#B91C1C',
  },
  alarmTitle: {
    fontSize: 16,
    fontWeight: '800',
    marginBottom: 6,
  },
  alarmBody: {
    color: COLORS.text,
    fontSize: 14,
    fontWeight: '600',
    lineHeight: 20,
  },
  actionRow: {
    flexDirection: 'row',
    gap: 8,
  },
  modeButton: {
    flex: 1,
    backgroundColor: COLORS.card,
    borderRadius: 14,
    paddingVertical: 12,
    paddingHorizontal: 8,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: COLORS.cardBorder,
  },
  modeButtonActive: {
    borderColor: '#60A5FA',
    backgroundColor: '#172554',
  },
  modeButtonText: {
    color: COLORS.text,
    fontWeight: '700',
    fontSize: 13,
    textAlign: 'center',
  },
  modeButtonHint: {
    color: COLORS.muted,
    fontSize: 11,
    marginTop: 4,
  },
  simulationPanel: {
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: COLORS.simulationBorder,
    borderRadius: 18,
    padding: 16,
    backgroundColor: '#0F172A',
  },
  simulationRow: {
    gap: 8,
  },
  simButton: {
    borderWidth: 1,
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: 'center',
    backgroundColor: COLORS.card,
  },
  simButtonText: {
    color: COLORS.text,
    fontWeight: '700',
  },
  statsHeader: {
    flexDirection: 'row',
    marginBottom: 6,
  },
  statsRow: {
    flexDirection: 'row',
    paddingVertical: 7,
    borderTopWidth: 1,
    borderTopColor: COLORS.cardBorder,
  },
  statsLabel: {
    width: 42,
    color: COLORS.muted,
    fontWeight: '700',
  },
  statsHeadCell: {
    flex: 1,
    color: COLORS.muted,
    fontSize: 12,
    fontWeight: '700',
    textAlign: 'right',
  },
  statsCell: {
    flex: 1,
    color: COLORS.text,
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
    borderRadius: 10,
    paddingVertical: 8,
    alignItems: 'center',
    backgroundColor: COLORS.cardAlt,
    borderWidth: 1,
    borderColor: COLORS.cardBorder,
  },
  segmentButtonActive: {
    backgroundColor: '#172554',
    borderColor: '#60A5FA',
  },
  segmentText: {
    color: COLORS.muted,
    fontWeight: '700',
    fontSize: 12,
  },
  segmentTextActive: {
    color: COLORS.text,
  },
  chartBox: {
    minHeight: 150,
  },
  chartPlot: {
    height: 140,
    position: 'relative',
  },
  chartBars: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 3,
  },
  chartBarSlot: {
    flex: 1,
    height: '100%',
    justifyContent: 'flex-end',
  },
  chartBar: {
    width: '100%',
    borderRadius: 3,
    minHeight: 4,
  },
  thresholdLine: {
    position: 'absolute',
    left: 0,
    right: 0,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  thresholdDash: {
    width: 8,
    height: 2,
    backgroundColor: COLORS.danger,
    opacity: 0.85,
  },
  chartHint: {
    color: COLORS.muted,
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
    color: COLORS.text,
    fontWeight: '700',
    marginBottom: 10,
  },
  tableHeader: {
    flexDirection: 'row',
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.cardBorder,
  },
  tableHead: {
    color: COLORS.muted,
    fontSize: 12,
    fontWeight: '700',
  },
  historyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.cardBorder,
  },
  historyTime: {
    color: COLORS.muted,
    fontSize: 12,
  },
  historyMetric: {
    color: COLORS.text,
    fontSize: 13,
  },
  historyPpm: {
    color: COLORS.text,
    fontWeight: '700',
  },
  colTime: {
    width: 72,
  },
  colMetric: {
    width: 48,
  },
  colPpm: {
    width: 44,
  },
  colBadge: {
    flex: 1,
    alignItems: 'flex-end',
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
    color: COLORS.text,
    fontWeight: '700',
    fontSize: 12,
  },
  deviceRow: {
    borderWidth: 1,
    borderColor: COLORS.cardBorder,
    borderRadius: 12,
    padding: 12,
    marginBottom: 8,
    backgroundColor: COLORS.cardAlt,
  },
  deviceRowActive: {
    borderColor: '#60A5FA',
    backgroundColor: '#172554',
  },
  deviceName: {
    color: COLORS.text,
    fontWeight: '700',
  },
  deviceAddress: {
    color: COLORS.muted,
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
    borderRadius: 14,
    backgroundColor: COLORS.cardAlt,
    borderWidth: 1,
    borderColor: COLORS.cardBorder,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepButtonText: {
    color: COLORS.text,
    fontSize: 26,
    fontWeight: '700',
  },
  thresholdValueBox: {
    flex: 1,
    height: 52,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#172554',
  },
  thresholdValue: {
    color: COLORS.text,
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
    color: COLORS.text,
    fontWeight: '700',
    marginBottom: 4,
  },
  terminalCard: {
    backgroundColor: COLORS.card,
    borderRadius: 18,
    padding: 16,
    borderWidth: 1,
    borderColor: COLORS.cardBorder,
  },
  terminalBox: {
    backgroundColor: '#020617',
    borderRadius: 12,
    padding: 12,
    minHeight: 180,
    borderWidth: 1,
    borderColor: '#1E293B',
  },
  terminalLine: {
    color: '#86EFAC',
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
    fontSize: 12,
    lineHeight: 18,
  },
  guideRow: {
    flexDirection: 'row',
    gap: 10,
    paddingVertical: 8,
    borderTopWidth: 1,
    borderTopColor: COLORS.cardBorder,
  },
  guideSwatch: {
    width: 10,
    borderRadius: 6,
  },
  guideCopy: {
    flex: 1,
  },
  guideRange: {
    color: COLORS.text,
    fontWeight: '700',
    marginBottom: 2,
  },
  guideBody: {
    color: COLORS.text,
    lineHeight: 21,
    marginBottom: 10,
  },
  guideMeta: {
    color: COLORS.muted,
    marginBottom: 4,
  },
  tabBar: {
    flexDirection: 'row',
    backgroundColor: COLORS.tabBar,
    borderTopWidth: 1,
    borderTopColor: COLORS.cardBorder,
    paddingTop: 8,
    paddingHorizontal: 8,
    gap: 6,
  },
  tabItem: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 8,
    borderRadius: 12,
  },
  tabItemActive: {
    backgroundColor: '#172554',
  },
  tabLabel: {
    color: COLORS.muted,
    fontWeight: '800',
    fontSize: 13,
  },
  tabLabelActive: {
    color: COLORS.text,
  },
  tabHint: {
    color: COLORS.muted,
    fontSize: 10,
    marginTop: 2,
  },
});

export default App;
