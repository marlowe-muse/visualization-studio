// Drum glove v0: one piezo -> Bluetooth LE MIDI note (ESP-WROOM-32, arduino-esp32 3.3)
// Piezo + 1 MOhm in parallel on GPIO34 -> GND. A tap sends note-on (velocity from its
// peak), note-off once the piezo stops ringing. USB serial at 115200 logs every tap.
#include <BLEDevice.h>
#include <BLEServer.h>
#include <BLE2902.h>

#define MIDI_SERVICE_UUID "03B80E5A-EDE8-4B33-A751-6CE34EC4C700"
#define MIDI_CHAR_UUID    "7772E5DB-3868-4112-A1A9-F2669D106BF3"

const int PIEZO_PIN = 34;
const int THRESHOLD = 600;              // idle noise peaks ~300 (2026-11-01)
const int RELEASE = 300;                // must fall below this to re-arm
const unsigned long PEAK_MS = 4;        // a piezo spike peaks within a few ms
const unsigned long QUIET_MS = 30;      // re-arm after this long below RELEASE
const uint8_t NOTE = 36;                // Visualizer Lab: base note 36 = pad 1
const uint8_t CHANNEL = 9;              // MIDI channel 10 (drums), zero-based

BLECharacteristic *midiChar = nullptr;
bool connected = false;
unsigned long tapCount = 0;

class ServerCallbacks : public BLEServerCallbacks {
  void onConnect(BLEServer *server) override {
    connected = true;
    Serial.println("BLE MIDI connected");
  }
  void onDisconnect(BLEServer *server) override {
    connected = false;
    Serial.println("BLE MIDI disconnected, advertising again");
    BLEDevice::startAdvertising();
  }
};

// Every message goes two ways: a "MIDI 99 24 5a" line on USB serial (the Visualizer Lab's
// Web Serial input on a PC) and one BLE MIDI packet (header + timestamp + the message).
void sendMidi(uint8_t status, uint8_t data1, uint8_t data2) {
  Serial.printf("MIDI %02x %02x %02x\n", status, data1, data2);
  if (!connected) return;
  uint16_t ts = millis() & 0x1FFF;
  uint8_t packet[5] = {
    (uint8_t)(0x80 | ((ts >> 7) & 0x3F)),
    (uint8_t)(0x80 | (ts & 0x7F)),
    status, data1, data2
  };
  midiChar->setValue(packet, sizeof(packet));
  midiChar->notify();
}

// Peak 600..4095 -> velocity 1..127, square-root curve so soft taps still read
uint8_t velocityFor(int peak) {
  float x = (float)(peak - THRESHOLD) / (4095 - THRESHOLD);
  if (x < 0) x = 0;
  if (x > 1) x = 1;
  return (uint8_t)(1 + 126 * sqrtf(x));
}

void setup() {
  Serial.begin(115200);

  BLEDevice::init("Drum Glove");
  BLEServer *server = BLEDevice::createServer();
  server->setCallbacks(new ServerCallbacks());
  BLEService *service = server->createService(MIDI_SERVICE_UUID);
  midiChar = service->createCharacteristic(
    MIDI_CHAR_UUID,
    BLECharacteristic::PROPERTY_READ | BLECharacteristic::PROPERTY_WRITE_NR |
    BLECharacteristic::PROPERTY_NOTIFY);
  midiChar->addDescriptor(new BLE2902());
  service->start();

  BLEAdvertising *adv = BLEDevice::getAdvertising();
  adv->addServiceUUID(MIDI_SERVICE_UUID);  // the app's scan filters on this UUID
  adv->setScanResponse(true);              // the name goes in the scan response
  BLEDevice::startAdvertising();
  Serial.println("Drum Glove advertising as BLE MIDI");
}

void loop() {
  int val = analogRead(PIEZO_PIN);  // 0-4095
  if (val <= THRESHOLD) return;

  // catch the spike's peak, then send the note straight away
  int peak = val;
  unsigned long start = millis();
  while (millis() - start < PEAK_MS) {
    int v = analogRead(PIEZO_PIN);
    if (v > peak) peak = v;
  }
  uint8_t velocity = velocityFor(peak);
  sendMidi(0x90 | CHANNEL, NOTE, velocity);

  // hold the note while the piezo rings, release once it has been quiet
  unsigned long quietSince = millis();
  while (millis() - quietSince < QUIET_MS) {
    if (analogRead(PIEZO_PIN) > RELEASE) quietSince = millis();
  }
  sendMidi(0x80 | CHANNEL, NOTE, 0);

  tapCount++;
  Serial.printf("TAP! #%lu peak=%d vel=%u held=%lums %s\n", tapCount, peak, velocity,
                millis() - start - QUIET_MS, connected ? "sent" : "(no BLE client)");
}
