/**
 * AeroSense — Hava kalitesi ve ortam izleme
 *
 * @format
 */

import notifee, {AndroidImportance} from '@notifee/react-native';
import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  Alert,
  FlatList,
  Modal,
  PermissionsAndroid,
  Platform,
  Pressable,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import RNBluetoothClassic, {
  BluetoothDevice,
  BluetoothEventSubscription,
} from 'react-native-bluetooth-classic';
import {SafeAreaProvider, useSafeAreaInsets} from 'react-native-safe-area-context';
import Svg, {Circle} from 'react-native-svg';

type MonitorMode = 'car' | 'home';

type AirQualityLevel = 'safe' | 'medium' | 'danger';

type SensorReading = {
  id: string;
  timestamp: Date;
  temperature: number;
  humidity: number;
  ppm: number;
};

const COLORS = {
  background: '#0B1120',
  card: '#131C31',
  cardBorder: '#1E2A44',
  text: '#F8FAFC',
  muted: '#94A3B8',
  temperature: '#F97316',
  humidity: '#38BDF8',
  safe: '#10B981',
  medium: '#F59E0B',
  danger: '#EF4444',
  alarmIdleBg: '#FDE8E8',
  alarmIdleText: '#7F1D1D',
  alarmActiveBg: '#B91C1C',
  connected: '#16A34A',
  button: '#1D4ED8',
  simulationBorder: '#64748B',
};

const MODE_THRESHOLDS: Record<MonitorMode, number> = {
  car: 150,
  home: 250,
};

const MODE_LABELS: Record<MonitorMode, string> = {
  car: 'Araç İçi Modu',
  home: 'Ev Modu',
};

const MEDIUM_PPM_FLOOR = 100;
const HISTORY_LIMIT = 30;
const GAS_ALERT_CHANNEL_ID = 'gas-alert';
const GAS_ALERT_NOTIFICATION_ID = 'gas-alert-notification';
const INITIAL_TEMPERATURE = 24.5;
const INITIAL_HUMIDITY = 48;
const INITIAL_PPM = 75;

function getAirQualityLevel(ppm: number, threshold: number): AirQualityLevel {
  if (ppm > threshold) {
    return 'danger';
  }
  if (ppm > MEDIUM_PPM_FLOOR) {
    return 'medium';
  }
  return 'safe';
}

function getAirQualityMeta(level: AirQualityLevel): {
  label: string;
  color: string;
} {
  if (level === 'danger') {
    return {label: 'TEHLİKELİ!', color: COLORS.danger};
  }
  if (level === 'medium') {
    return {label: 'ORTA (DİKKAT)', color: COLORS.medium};
  }
  return {label: 'GÜVENLİ (İYİ)', color: COLORS.safe};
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
  return date.toLocaleTimeString('tr-TR', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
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

type CircularGaugeProps = {
  label: string;
  value: number;
  max: number;
  color: string;
  displayValue: string;
};

function CircularGauge({
  label,
  value,
  max,
  color,
  displayValue,
}: CircularGaugeProps) {
  const size = 148;
  const strokeWidth = 12;
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const progress = Math.min(Math.max(value / max, 0), 1);
  const strokeDashoffset = circumference * (1 - progress);

  return (
    <View style={styles.gaugeCard}>
      <View style={styles.gaugeWrap}>
        <Svg width={size} height={size}>
          <Circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            stroke="#1E293B"
            strokeWidth={strokeWidth}
            fill="none"
          />
          <Circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            stroke={color}
            strokeWidth={strokeWidth}
            fill="none"
            strokeDasharray={`${circumference} ${circumference}`}
            strokeDashoffset={strokeDashoffset}
            strokeLinecap="round"
            rotation="-90"
            origin={`${size / 2}, ${size / 2}`}
          />
        </Svg>
        <View style={styles.gaugeCenter}>
          <Text style={[styles.gaugeValue, {color}]}>{displayValue}</Text>
        </View>
      </View>
      <Text style={styles.gaugeLabel}>{label}</Text>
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
  const [temperature, setTemperature] = useState(INITIAL_TEMPERATURE);
  const [humidity, setHumidity] = useState(INITIAL_HUMIDITY);
  const [ppm, setPpm] = useState(INITIAL_PPM);
  const [mode, setMode] = useState<MonitorMode>('car');
  const [history, setHistory] = useState<SensorReading[]>([]);
  const [historyVisible, setHistoryVisible] = useState(false);
  const [connected, setConnected] = useState(false);
  const [connecting, setConnecting] = useState(false);

  const deviceRef = useRef<BluetoothDevice | null>(null);
  const readSubscriptionRef = useRef<BluetoothEventSubscription | null>(null);
  const disconnectSubscriptionRef = useRef<BluetoothEventSubscription | null>(
    null,
  );
  const serialBufferRef = useRef('');
  const thresholdRef = useRef(MODE_THRESHOLDS.car);
  const alertSentRef = useRef(false);
  const readingRef = useRef({
    temperature: INITIAL_TEMPERATURE,
    humidity: INITIAL_HUMIDITY,
    ppm: INITIAL_PPM,
  });

  const threshold = MODE_THRESHOLDS[mode];
  const airQuality = useMemo(
    () => getAirQualityLevel(ppm, threshold),
    [ppm, threshold],
  );
  const airQualityMeta = getAirQualityMeta(airQuality);
  const alarmActive = ppm > threshold;

  const evaluateAlarm = useCallback(async (nextPpm: number) => {
    const activeThreshold = thresholdRef.current;
    if (nextPpm > activeThreshold) {
      if (!alertSentRef.current) {
        alertSentRef.current = true;
        await sendGasAlert(nextPpm, activeThreshold);
      }
      return;
    }
    alertSentRef.current = false;
  }, []);

  const applyReading = useCallback(
    (nextTemperature: number, nextHumidity: number, nextPpm: number) => {
      readingRef.current = {
        temperature: nextTemperature,
        humidity: nextHumidity,
        ppm: nextPpm,
      };
      setTemperature(nextTemperature);
      setHumidity(nextHumidity);
      setPpm(nextPpm);
      setHistory(current => {
        const entry: SensorReading = {
          id: `${Date.now()}-${Math.random().toString(16).slice(2)}`,
          timestamp: new Date(),
          temperature: nextTemperature,
          humidity: nextHumidity,
          ppm: nextPpm,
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
          applyReading(parsed.temperature, parsed.humidity, parsed.ppm);
        }
      });

      const leftover = parseSensorLine(serialBufferRef.current);
      if (leftover && serialBufferRef.current.includes(',')) {
        applyReading(leftover.temperature, leftover.humidity, leftover.ppm);
        serialBufferRef.current = '';
      }
    },
    [applyReading],
  );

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

    if (!device) {
      return;
    }

    try {
      await device.disconnect();
    } catch {
      // Cihaz zaten kopmuş olabilir.
    }
  }, [clearBluetoothSubscriptions]);

  const connectToHc05 = useCallback(async () => {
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

      const bondedDevices = await RNBluetoothClassic.getBondedDevices();
      const hc05 = bondedDevices.find(device =>
        (device.name ?? '').includes('HC-05'),
      );

      if (!hc05) {
        Alert.alert(
          'HC-05 Bulunamadı',
          'Eşleşmiş cihazlar arasında adı HC-05 içeren bir cihaz yok. Lütfen önce HC-05 modülünü telefonunuzla eşleştirin.',
        );
        return;
      }

      const alreadyConnected = await hc05.isConnected();
      if (!alreadyConnected) {
        const didConnect = await hc05.connect({delimiter: '\n'});
        if (!didConnect) {
          Alert.alert(
            'Bağlantı Başarısız',
            'HC-05 cihazına bağlanılamadı. Modülün açık ve menzilde olduğundan emin olun.',
          );
          return;
        }
      }

      deviceRef.current = hc05;
      serialBufferRef.current = '';
      readSubscriptionRef.current = hc05.onDataReceived(event => {
        handleIncomingChunk(event.data);
      });
      disconnectSubscriptionRef.current = RNBluetoothClassic.onDeviceDisconnected(
        () => {
          clearBluetoothSubscriptions();
          deviceRef.current = null;
          setConnected(false);
        },
      );
      setConnected(true);
    } catch {
      Alert.alert(
        'Bağlantı Hatası',
        'HC-05 bağlantısı sırasında bir sorun oluştu. Bluetooth izinlerini ve eşleşmeyi kontrol edin.',
      );
    } finally {
      setConnecting(false);
    }
  }, [clearBluetoothSubscriptions, connecting, handleIncomingChunk]);

  const handleBluetoothPress = useCallback(() => {
    if (connected) {
      disconnectDevice().catch(() => undefined);
      return;
    }
    connectToHc05().catch(() => undefined);
  }, [connectToHc05, connected, disconnectDevice]);

  const changeMode = useCallback(
    (nextMode: MonitorMode) => {
      setMode(nextMode);
      thresholdRef.current = MODE_THRESHOLDS[nextMode];
      evaluateAlarm(readingRef.current.ppm).catch(() => undefined);
    },
    [evaluateAlarm],
  );

  const applySimulation = useCallback(
    (nextPpm: number) => {
      applyReading(
        readingRef.current.temperature,
        readingRef.current.humidity,
        nextPpm,
      );
    },
    [applyReading],
  );

  useEffect(() => {
    requestStartupPermissions().catch(() => undefined);
    return () => {
      disconnectDevice().catch(() => undefined);
    };
  }, [disconnectDevice]);

  const mediumSimulationPpm = mode === 'car' ? 120 : 200;

  return (
    <View style={[styles.screen, {paddingTop: insets.top + 8}]}>
      <ScrollView
        contentContainerStyle={[
          styles.content,
          {paddingBottom: insets.bottom + 24},
        ]}
        showsVerticalScrollIndicator={false}>
        <Text style={styles.appTitle}>AeroSense</Text>
        <Text style={styles.appSubtitle}>Hava kalitesi ve ortam izleme</Text>

        <View style={styles.card}>
          <Text style={styles.sectionTitle}>Bluetooth Bağlantısı</Text>
          <Text style={styles.helperText}>
            {connected
              ? 'HC-05 bağlı. Arduino verisi: sicaklik,nem,ppm'
              : 'Eşleşmiş HC-05 cihazına bağlanın.'}
          </Text>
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
                  : 'Cihaza Bağlan'}
            </Text>
          </Pressable>
        </View>

        <View style={styles.gaugeRow}>
          <CircularGauge
            label="Sıcaklık"
            value={temperature}
            max={50}
            color={COLORS.temperature}
            displayValue={`${temperature.toFixed(1)} °C`}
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
          <Text style={styles.sectionTitle}>Hava Kalitesi</Text>
          <Text style={styles.ppmValue}>{ppm.toFixed(0)} PPM</Text>
          <View
            style={[styles.badge, {backgroundColor: `${airQualityMeta.color}22`}]}>
            <Text style={[styles.badgeText, {color: airQualityMeta.color}]}>
              {airQualityMeta.label}
            </Text>
          </View>
          <Text style={styles.helperText}>
            Aktif mod: {MODE_LABELS[mode]} · Sınır: {threshold} PPM
          </Text>
        </View>

        <View
          style={[
            styles.card,
            styles.alarmCard,
            alarmActive ? styles.alarmActive : styles.alarmIdle,
          ]}>
          <Text
            style={[
              styles.sectionTitleOnAlarm,
              alarmActive ? styles.alarmActiveText : styles.alarmIdleText,
            ]}>
            Kritik Durum & Alarm
          </Text>
          <Text
            style={[
              styles.alarmTitle,
              alarmActive ? styles.alarmActiveText : styles.alarmIdleText,
            ]}>
            {alarmActive
              ? 'ALARM DURUMU: TEHLİKE AKTİF!'
              : 'ALARM DURUMU: NORMAL / AKTİF DEĞİL'}
          </Text>
          <Text
            style={[
              styles.alarmBody,
              alarmActive ? styles.alarmActiveText : styles.alarmIdleText,
            ]}>
            {alarmActive
              ? 'GAZ SINIRI AŞILDI! ORTAMI HAVALANDIRIN'
              : 'TEHLİKE ANINDA ÇALACAKTIR'}
          </Text>
        </View>

        <View style={styles.actionRow}>
          <Pressable
            onPress={() => changeMode('car')}
            style={[
              styles.modeButton,
              mode === 'car' && styles.modeButtonActive,
            ]}>
            <Text style={styles.modeButtonText}>Araç İçi Modu</Text>
            <Text style={styles.modeButtonHint}>150 PPM</Text>
          </Pressable>
          <Pressable
            onPress={() => changeMode('home')}
            style={[
              styles.modeButton,
              mode === 'home' && styles.modeButtonActive,
            ]}>
            <Text style={styles.modeButtonText}>Ev Modu</Text>
            <Text style={styles.modeButtonHint}>250 PPM</Text>
          </Pressable>
          <Pressable
            onPress={() => setHistoryVisible(true)}
            style={styles.modeButton}>
            <Text style={styles.modeButtonText}>Geçmiş Veriler</Text>
            <Text style={styles.modeButtonHint}>Son 30</Text>
          </Pressable>
        </View>

        <View style={styles.simulationPanel}>
          <Text style={styles.sectionTitle}>Simülasyon / Test</Text>
          <Text style={styles.helperText}>
            Devre henüz kurulu olmadığı için PPM değerini buradan deneyebilirsiniz.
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
      </ScrollView>

      <Modal
        visible={historyVisible}
        animationType="slide"
        transparent
        onRequestClose={() => setHistoryVisible(false)}>
        <View style={styles.modalBackdrop}>
          <View style={[styles.modalCard, {paddingBottom: insets.bottom + 16}]}>
            <View style={styles.modalHeader}>
              <Text style={styles.sectionTitle}>Geçmiş Veriler</Text>
              <Pressable onPress={() => setHistoryVisible(false)}>
                <Text style={styles.closeText}>Kapat</Text>
              </Pressable>
            </View>
            {history.length === 0 ? (
              <Text style={styles.helperText}>
                Henüz kayıtlı ölçüm yok. Simülasyon veya Bluetooth verisi bekleniyor.
              </Text>
            ) : (
              <FlatList
                data={history}
                keyExtractor={item => item.id}
                renderItem={({item}) => (
                  <View style={styles.historyRow}>
                    <Text style={styles.historyTime}>
                      {formatClock(item.timestamp)}
                    </Text>
                    <Text style={styles.historyMetric}>
                      {item.temperature.toFixed(1)} °C
                    </Text>
                    <Text style={styles.historyMetric}>
                      %{item.humidity.toFixed(0)}
                    </Text>
                    <Text style={styles.historyPpm}>
                      {item.ppm.toFixed(0)} PPM
                    </Text>
                  </View>
                )}
              />
            )}
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: COLORS.background,
  },
  content: {
    paddingHorizontal: 16,
    gap: 14,
  },
  appTitle: {
    color: COLORS.text,
    fontSize: 28,
    fontWeight: '800',
  },
  appSubtitle: {
    color: COLORS.muted,
    marginTop: -8,
    marginBottom: 4,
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
    fontSize: 18,
    fontWeight: '700',
    marginBottom: 8,
  },
  sectionTitleOnAlarm: {
    fontSize: 18,
    fontWeight: '700',
    marginBottom: 8,
    color: '#111827',
  },
  helperText: {
    color: COLORS.muted,
    fontSize: 13,
    lineHeight: 18,
    marginBottom: 12,
  },
  primaryButton: {
    backgroundColor: COLORS.button,
    borderRadius: 12,
    paddingVertical: 14,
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
    fontSize: 16,
  },
  gaugeRow: {
    flexDirection: 'row',
    gap: 12,
  },
  gaugeCard: {
    flex: 1,
    backgroundColor: COLORS.card,
    borderRadius: 18,
    paddingVertical: 16,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: COLORS.cardBorder,
  },
  gaugeWrap: {
    width: 148,
    height: 148,
    alignItems: 'center',
    justifyContent: 'center',
  },
  gaugeCenter: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  gaugeValue: {
    fontSize: 18,
    fontWeight: '800',
  },
  gaugeLabel: {
    color: COLORS.text,
    marginTop: 8,
    fontWeight: '600',
  },
  ppmValue: {
    color: COLORS.text,
    fontSize: 42,
    fontWeight: '800',
    marginBottom: 10,
  },
  badge: {
    alignSelf: 'flex-start',
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 6,
    marginBottom: 10,
  },
  badgeText: {
    fontWeight: '800',
    letterSpacing: 0.4,
  },
  alarmCard: {
    borderWidth: 0,
  },
  alarmIdle: {
    backgroundColor: COLORS.alarmIdleBg,
  },
  alarmActive: {
    backgroundColor: COLORS.alarmActiveBg,
  },
  alarmIdleText: {
    color: COLORS.alarmIdleText,
  },
  alarmActiveText: {
    color: '#FFFFFF',
  },
  alarmTitle: {
    fontSize: 16,
    fontWeight: '800',
    marginBottom: 6,
  },
  alarmBody: {
    fontSize: 14,
    fontWeight: '600',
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
    fontSize: 12,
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
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(2, 6, 23, 0.72)',
    justifyContent: 'flex-end',
  },
  modalCard: {
    backgroundColor: COLORS.card,
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    padding: 16,
    maxHeight: '75%',
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  closeText: {
    color: '#93C5FD',
    fontWeight: '700',
  },
  historyRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.cardBorder,
  },
  historyTime: {
    color: COLORS.muted,
    width: 78,
  },
  historyMetric: {
    color: COLORS.text,
    width: 64,
  },
  historyPpm: {
    color: COLORS.text,
    fontWeight: '700',
    width: 72,
    textAlign: 'right',
  },
});

export default App;
