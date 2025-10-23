import makeWASocket, {
  DisconnectReason,
  useMultiFileAuthState,
  makeCacheableSignalKeyStore,
  fetchLatestBaileysVersion
} from "@whiskeysockets/baileys";
import pino from "pino";
import qrcode from "qrcode-terminal";
import fs from "fs";
import MessageProcessor from './message-processor.js';

const AUTH_DIR = "baileys_auth_info";

class SecretaryBot {
  constructor() {
    this.messageProcessor = new MessageProcessor();
    this.sock = null;
    this.isConnected = false;
  }

  async initialize() {
    console.log(`🚀 Iniciando Secretária Pessoal IA...`);
    
    this.checkSessionStatus();

    try {
      const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR);
      const { version } = await fetchLatestBaileysVersion();

      this.sock = makeWASocket({
        version,
        auth: {
          creds: state.creds,
          keys: makeCacheableSignalKeyStore(state.keys, pino({ level: "fatal" })),
        },
        logger: pino({ level: "error" }),
        printQRInTerminal: false,
        browser: ["Windows", "Chrome", "120.0.0.0"],
        connectTimeoutMs: 60000,
        keepAliveIntervalMs: 15000,
      });

      this.setupEventHandlers(saveCreds);
      
    } catch (error) {
      console.error("💥 Erro na inicialização:", error);
      this.restart(10000);
    }
  }

  setupEventHandlers(saveCreds) {
    this.sock.ev.on("creds.update", saveCreds);
    this.sock.ev.on("connection.update", (update) => {
      this.handleConnectionUpdate(update);
    });
    this.sock.ev.on("messages.upsert", async (msg) => {
      await this.handleIncomingMessage(msg);
    });
  }

  handleConnectionUpdate(update) {
    const { connection, lastDisconnect, qr } = update;

    if (qr) {
      this.showQRCode(qr);
    }

    if (connection === "close") {
      this.handleDisconnection(lastDisconnect);
    } 
    else if (connection === "open") {
      this.handleSuccessfulConnection();
    }
  }

  showQRCode(qr) {
    console.clear();
    console.log("=".repeat(50));
    console.log("📱 SECRETÁRIA PESSOAL - QR CODE");
    console.log("=".repeat(50));
    qrcode.generate(qr, { small: true });
    console.log("\n💡 Escaneie com o WhatsApp");
    console.log("🔒 Sessão persistente ativada");
    console.log("=".repeat(50));
  }

  handleDisconnection(lastDisconnect) {
    const statusCode = lastDisconnect?.error?.output?.statusCode;
    const reason = DisconnectReason[statusCode] || statusCode;
    
    console.log("❌ Conexão fechada:", reason);
    this.isConnected = false;
    this.messageProcessor.stopReminderService();

    if (statusCode !== DisconnectReason.loggedOut) {
      console.log("🔄 Reconectando em 5 segundos...");
      this.restart(5000);
    } else {
      console.log("🔒 Logged out - limpando sessão...");
      this.clearSession();
      this.restart(10000);
    }
  }

  handleSuccessfulConnection() {
    this.isConnected = true;
    console.log("🎉 SECRETÁRIA PESSOAL CONECTADA!");
    console.log("👤 Usuário:", this.sock.user?.name || this.sock.user?.id);
    console.log("🤖 IA + Agenda inteligente");
    console.log("🔔 Sistema de lembretes ativado");
    
    this.messageProcessor.startReminderService(this);
  }

  async handleIncomingMessage(msg) {
    try {
      const message = msg.messages[0];
      
      if (!message?.message || message.key.fromMe || message.key.remoteJid === 'status@broadcast') {
        return;
      }

      const from = message.key.remoteJid;
      const body = this.extractMessageBody(message);
      
      if (!body) return;

      console.log(`📩 [${from}] : "${body}"`);

      await this.sock.sendPresenceUpdate('composing', from);

      const response = await this.messageProcessor.processMessage(from, body);

      await this.sock.sendMessage(from, { text: response });
      console.log(`✅ Resposta enviada para ${from}`);

    } catch (error) {
      console.error('❌ Erro no handler:', error);
    }
  }

  extractMessageBody(message) {
    try {
      const msg = message.message;
      return (
        msg?.conversation ||
        msg?.extendedTextMessage?.text ||
        msg?.imageMessage?.caption ||
        msg?.videoMessage?.caption ||
        ""
      ).trim();
    } catch (error) {
      return "";
    }
  }

  checkSessionStatus() {
    if (fs.existsSync(AUTH_DIR)) {
      console.log("💾 Sessão salva encontrada");
      return true;
    } else {
      console.log("🔐 Nova sessão - QR Code necessário");
      return false;
    }
  }

  clearSession() {
    if (fs.existsSync(AUTH_DIR)) {
      fs.rmSync(AUTH_DIR, { recursive: true, force: true });
      console.log("🗑️ Sessão limpa");
    }
    this.messageProcessor.stopReminderService();
  }

  restart(delay = 5000) {
    console.log(`🔄 Reiniciando em ${delay/1000} segundos...`);
    setTimeout(() => {
      new SecretaryBot().initialize();
    }, delay);
  }
}

// Inicialização
console.log("=".repeat(50));
console.log("🤖 SECRETÁRIA PESSOAL IA - INICIANDO");
console.log("=".repeat(50));

new SecretaryBot().initialize();

// Graceful shutdown
process.on('SIGINT', () => {
  console.log('\n🛑 Desligando sistema...');
  process.exit(0);
});