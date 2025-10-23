import OllamaClient from './ollama-client.js';
import Database from './database.js';

class NaturalLanguageParser {
    constructor(ollamaClient) {
        this.ollama = ollamaClient;
    }

    async parseAppointmentFromText(userId, text) {
        try {
            console.log(`🧠 Analisando texto natural: "${text}"`);
            
            const prompt = this.createParsePrompt(text);
            const response = await this.ollama.generateResponse(prompt, '');
            
            return this.extractAppointmentData(response);
        } catch (error) {
            console.error('❌ Erro no parser natural:', error);
            return null;
        }
    }

    createParsePrompt(text) {
        const today = new Date();
        const tomorrow = new Date(today);
        tomorrow.setDate(tomorrow.getDate() + 1);

        return `Analise este texto em português e extraia informações de agendamento. Hoje é ${today.toLocaleDateString('pt-BR')}.

Texto: "${text}"

Extraia estas informações em formato JSON:
{
  "title": "título do compromisso",
  "date": "data em formato ISO (YYYY-MM-DD)",
  "time": "hora em formato 24h (HH:MM)",
  "duration": "duração em minutos (padrão 60 se não especificado)",
  "description": "descrição ou detalhes",
  "location": "local se mencionado"
}

Regras:
- Para datas relativas: "hoje" = ${today.toISOString().split('T')[0]}, "amanhã" = ${tomorrow.toISOString().split('T')[0]}
- Dias da semana: considere a semana atual começando de hoje
- Horários: converta para formato 24h
- Se informação estiver faltando, use null

Responda APENAS com o JSON, sem explicações.`;
    }

    extractAppointmentData(response) {
        try {
            const jsonMatch = response.match(/\{[\s\S]*\}/);
            if (jsonMatch) {
                const data = JSON.parse(jsonMatch[0]);
                return this.validateAndFormatData(data);
            }
        } catch (error) {
            console.error('❌ Erro ao extrair JSON:', error);
        }
        return null;
    }

    validateAndFormatData(data) {
        const result = {
            title: data.title || 'Compromisso sem título',
            description: data.description || '',
            location: data.location || '',
            duration: data.duration || 60
        };

        if (data.date && data.time) {
            const dateTime = this.combineDateTime(data.date, data.time);
            if (dateTime) {
                result.date = dateTime.toISOString();
            }
        }

        if (!result.date) {
            const inferredDate = this.inferDateTime(data);
            if (inferredDate) {
                result.date = inferredDate.toISOString();
            }
        }

        return result.date ? result : null;
    }

    combineDateTime(dateStr, timeStr) {
        try {
            const [year, month, day] = dateStr.split('-').map(Number);
            const [hours, minutes] = timeStr.split(':').map(Number);
            const date = new Date(year, month - 1, day, hours, minutes);
            return date.toString() !== 'Invalid Date' ? date : null;
        } catch (error) {
            return null;
        }
    }

    inferDateTime(data) {
        const today = new Date();
        
        if (data.date && typeof data.date === 'string') {
            const inferred = this.parseNaturalDate(data.date, today);
            if (inferred) {
                if (data.time) {
                    const [hours, minutes] = data.time.split(':').map(Number);
                    inferred.setHours(hours, minutes);
                } else {
                    inferred.setHours(9, 0);
                }
                return inferred;
            }
        }
        
        return null;
    }

    parseNaturalDate(dateText, referenceDate) {
        const text = dateText.toLowerCase().trim();
        const date = new Date(referenceDate);

        if (text.includes('hoje')) {
            return date;
        }

        if (text.includes('amanhã') || text.includes('amanha')) {
            date.setDate(date.getDate() + 1);
            return date;
        }

        const dayMap = {
            'segunda': 1, 'terça': 2, 'terca': 2, 'quarta': 3, 
            'quinta': 4, 'sexta': 5, 'sábado': 6, 'sabado': 6, 'domingo': 0
        };

        for (const [dayName, dayOffset] of Object.entries(dayMap)) {
            if (text.includes(dayName)) {
                const currentDay = referenceDate.getDay();
                let daysToAdd = dayOffset - currentDay;
                if (daysToAdd <= 0) daysToAdd += 7;
                date.setDate(referenceDate.getDate() + daysToAdd);
                return date;
            }
        }

        const dateMatch = text.match(/(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?/);
        if (dateMatch) {
            const [, day, month, year] = dateMatch;
            const fullYear = year || referenceDate.getFullYear();
            const dateObj = new Date(fullYear, month - 1, day);
            return dateObj.toString() !== 'Invalid Date' ? dateObj : null;
        }

        return null;
    }
}

class AppointmentManager {
    constructor(ollamaClient) {
        this.db = new Database();
        this.parser = new NaturalLanguageParser(ollamaClient);
        this.reminderInterval = null;
    }

    async processAppointmentCommand(userId, message) {
        const command = message.toLowerCase().trim();
        
        if (command.includes('agendar') || command.includes('marcar') || 
            this.looksLikeAppointmentCreation(message)) {
            return await this.startAppointmentCreation(userId, message);
        }
        else if (command.includes('listar') || command.includes('compromissos')) {
            return await this.listAppointments(userId);
        }
        else if (command.includes('hoje')) {
            return await this.listTodaysAppointments(userId);
        }
        else if (command.includes('amanhã') || command.includes('amanha')) {
            return await this.listTomorrowsAppointments(userId);
        }
        else if (command.includes('cancelar') || command.includes('desmarcar')) {
            return await this.startCancellation(userId);
        }
        else if (command.includes('configurar') || command.includes('config')) {
            return await this.showSettings(userId);
        }
        else {
            return await this.showAppointmentHelp(userId);
        }
    }

    looksLikeAppointmentCreation(message) {
        const keywords = [
            'reunião', 'reuniao', 'encontro', 'compromisso', 'consulta',
            'às', 'as', 'para', 'dia', 'horário', 'horario', 'quando',
            'segunda', 'terça', 'terca', 'quarta', 'quinta', 'sexta',
            'sábado', 'sabado', 'domingo'
        ];
        
        return keywords.some(keyword => 
            message.toLowerCase().includes(keyword)
        ) && (message.includes('às') || message.includes('as') || message.match(/\d{1,2}[h:]/));
    }

    async startAppointmentCreation(userId, message) {
        const user = this.db.saveUser(userId, {});
        
        if (this.looksLikeAppointmentCreation(message)) {
            const appointmentData = await this.parser.parseAppointmentFromText(userId, message);
            
            if (appointmentData) {
                const appointment = this.db.createAppointment(userId, appointmentData);
                this.db.createReminder(appointment.id, user.preferences.reminderTime);
                
                return this.formatAppointmentConfirmation(appointment);
            }
        }

        user.currentAction = 'creating_appointment';
        
        return `📅 Vamos agendar seu compromisso!\n\n` +
               `Me diga o que você gostaria de agendar, por exemplo:\n\n` +
               `• "Reunião com João na terça às 14h"\n` +
               `• "Consulta médica amanhã às 9:30"\n` +
               `• "Almoço de negócios sexta 12:30 no restaurante"\n` +
               `• "Apresentação do projeto dia 20/10 às 15h na sala 3"\n\n` +
               `Pode ser de qualquer forma que preferir!`;
    }

    async handleAppointmentCreation(userId, message) {
        const user = this.db.getUser(userId);
        if (!user || !user.currentAction) return null;

        try {
            console.log(`🔍 Processando agendamento: "${message}"`);
            
            const appointmentData = await this.parser.parseAppointmentFromText(userId, message);
            
            if (appointmentData) {
                const appointment = this.db.createAppointment(userId, appointmentData);
                this.db.createReminder(appointment.id, user.preferences.reminderTime);
                
                user.currentAction = null;
                user.appointmentData = null;
                
                return this.formatAppointmentConfirmation(appointment);
            } else {
                return `❌ Não consegui entender os detalhes do compromisso.\n\n` +
                       `Pode tentar de outra forma? Por exemplo:\n` +
                       `• "Reunião sexta 14h"\n` +
                       `• "Consulta amanhã 9:30"\n` +
                       `• "Encontro com Maria às 18h no café"\n\n` +
                       `Ou me diga:\n` +
                       `• O que é o compromisso\n` +
                       `• Quando (dia e horário)\n` +
                       `• Onde (opcional)`;
            }

        } catch (error) {
            console.error('Erro ao criar compromisso:', error);
            return '❌ Ocorreu um erro ao agendar. Pode tentar de forma mais simples?';
        }
    }

    async createAppointmentFromNaturalLanguage(userId, naturalText) {
        try {
            const appointmentData = await this.parser.parseAppointmentFromText(userId, naturalText);
            
            if (appointmentData) {
                const user = this.db.saveUser(userId, {});
                const appointment = this.db.createAppointment(userId, appointmentData);
                this.db.createReminder(appointment.id, user.preferences.reminderTime);
                
                return {
                    success: true,
                    appointment: appointment,
                    message: this.formatAppointmentConfirmation(appointment)
                };
            } else {
                return {
                    success: false,
                    message: 'Não consegui entender os detalhes do compromisso.'
                };
            }
        } catch (error) {
            console.error('Erro no agendamento natural:', error);
            return {
                success: false,
                message: 'Erro ao processar o agendamento.'
            };
        }
    }

    async listAppointments(userId, filter = 'upcoming') {
        const appointments = this.db.getUserAppointments(userId, { upcoming: true });
        
        if (appointments.length === 0) {
            return `📅 Você não tem compromissos agendados.\n\n` +
                   `Use "agendar" para criar um novo compromisso.`;
        }

        let response = `📅 *SEUS COMPROMISSOS*\n\n`;
        
        appointments.forEach((app, index) => {
            const date = new Date(app.date);
            const endTime = new Date(date.getTime() + app.duration * 60000);
            
            response += `${index + 1}. *${app.title}*\n`;
            response += `   📅 ${date.toLocaleDateString('pt-BR')}\n`;
            response += `   ⏰ ${date.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })} - ${endTime.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}\n`;
            
            if (app.location) {
                response += `   📍 ${app.location}\n`;
            }
            
            response += `   🆔 ${app.id}\n\n`;
        });

        response += `Use "cancelar [ID]" para cancelar um compromisso.`;
        return response;
    }

    async listTodaysAppointments(userId) {
        const today = new Date().toISOString().split('T')[0];
        const appointments = this.db.getUserAppointments(userId, { date: today });
        
        if (appointments.length === 0) {
            return `📅 Você não tem compromissos para hoje.`;
        }

        let response = `📅 *COMPROMISSOS DE HOJE*\n\n`;
        
        appointments.forEach((app, index) => {
            const date = new Date(app.date);
            
            response += `${index + 1}. *${app.title}*\n`;
            response += `   ⏰ ${date.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}\n`;
            
            if (app.location) {
                response += `   📍 ${app.location}\n`;
            }
            
            response += '\n';
        });

        return response;
    }

    async listTomorrowsAppointments(userId) {
        const tomorrow = new Date();
        tomorrow.setDate(tomorrow.getDate() + 1);
        const tomorrowStr = tomorrow.toISOString().split('T')[0];
        
        const appointments = this.db.getUserAppointments(userId, { date: tomorrowStr });
        
        if (appointments.length === 0) {
            return `📅 Você não tem compromissos para amanhã.`;
        }

        let response = `📅 *COMPROMISSOS DE AMANHÃ*\n\n`;
        
        appointments.forEach((app, index) => {
            const date = new Date(app.date);
            
            response += `${index + 1}. *${app.title}*\n`;
            response += `   ⏰ ${date.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}\n`;
            
            if (app.location) {
                response += `   📍 ${app.location}\n`;
            }
            
            response += '\n';
        });

        return response;
    }

    async startCancellation(userId) {
        const user = this.db.saveUser(userId, {});
        user.currentAction = 'cancelling_appointment';
        
        const appointments = this.db.getUserAppointments(userId, { upcoming: true });
        
        if (appointments.length === 0) {
            user.currentAction = null;
            return `❌ Você não tem compromissos para cancelar.`;
        }

        let response = `❌ *CANCELAR COMPROMISSO*\n\n` +
                       `Qual compromisso deseja cancelar?\n\n`;
        
        appointments.forEach((app, index) => {
            const date = new Date(app.date);
            response += `${index + 1}. ${app.title} (${date.toLocaleDateString('pt-BR')} - ${app.id})\n`;
        });

        response += `\nResponda com o número ou ID do compromisso.`;
        return response;
    }

    async handleCancellation(userId, message) {
        const user = this.db.getUser(userId);
        if (!user || !user.currentAction) return null;

        const appointments = this.db.getUserAppointments(userId, { upcoming: true });
        let appointmentToCancel = null;

        const numberMatch = message.match(/^\d+$/);
        if (numberMatch) {
            const index = parseInt(numberMatch[0]) - 1;
            if (index >= 0 && index < appointments.length) {
                appointmentToCancel = appointments[index];
            }
        }

        if (!appointmentToCancel) {
            appointmentToCancel = appointments.find(app => 
                app.id.toLowerCase().includes(message.toLowerCase())
            );
        }

        if (appointmentToCancel) {
            this.db.updateAppointment(appointmentToCancel.id, { status: 'cancelado' });
            user.currentAction = null;
            
            return `❌ *COMPROMISSO CANCELADO*\n\n` +
                   `"${appointmentToCancel.title}" foi cancelado.\n` +
                   `Data: ${new Date(appointmentToCancel.date).toLocaleDateString('pt-BR')}`;
        } else {
            return `❌ Não encontrei o compromisso. Verifique o número ou ID e tente novamente.`;
        }
    }

    async showSettings(userId) {
        const user = this.db.getUser(userId);
        
        return `⚙️ *CONFIGURAÇÕES DA AGENDA*\n\n` +
               `⏰ *Lembrete:* ${user.preferences.reminderTime} minutos antes\n` +
               `🌐 *Fuso horário:* ${user.preferences.timezone}\n` +
               `🗣️ *Idioma:* ${user.preferences.language}\n\n` +
               `Para alterar: "configurar lembrete 30"`;
    }

    formatAppointmentConfirmation(appointment) {
        const date = new Date(appointment.date);
        const endTime = new Date(date.getTime() + appointment.duration * 60000);
        
        let response = `✅ *COMPROMISSO AGENDADO!*\n\n` +
               `📌 *${appointment.title}*\n` +
               `📅 *Data:* ${date.toLocaleDateString('pt-BR', { 
                   weekday: 'long', 
                   year: 'numeric', 
                   month: 'long', 
                   day: 'numeric' 
               })}\n` +
               `⏰ *Horário:* ${date.toLocaleTimeString('pt-BR', { 
                   hour: '2-digit', 
                   minute: '2-digit' 
               })} - ${endTime.toLocaleTimeString('pt-BR', { 
                   hour: '2-digit', 
                   minute: '2-digit' 
               })}\n` +
               `⏱️ *Duração:* ${appointment.duration} minutos\n`;
        
        if (appointment.description) {
            response += `📝 *Descrição:* ${appointment.description}\n`;
        }
        
        if (appointment.location) {
            response += `📍 *Local:* ${appointment.location}\n`;
        }
        
        response += `\n🔔 Você receberá um lembrete 15 minutos antes.\n` +
                    `🆔 Código: ${appointment.id}`;
        
        return response;
    }

    async showAppointmentHelp(userId) {
        return `📅 *AJUDA DA AGENDA INTELIGENTE*\n\n` +
               `*Posso entender agendamentos de várias formas:*\n\n` +
               `🗓️ *Com datas específicas:*\n` +
               `"Reunião dia 15/10 às 14h"\n` +
               `"Consulta 20 outubro 9:30"\n\n` +
               `📆 *Com dias da semana:*\n` +
               `"Reunião na terça às 15h"\n` +
               `"Almoço sexta 12:30"\n\n` +
               `⏰ *Com referências temporais:*\n` +
               `"Encontro amanhã 18h"\n` +
               `"Apresentação hoje 16:30"\n\n` +
               `*Comandos úteis:*\n` +
               `• "agendar" - Novo compromisso\n` +
               `• "listar" - Todos compromissos\n` +
               `• "hoje" - Compromissos de hoje\n` +
               `• "cancelar" - Cancelar compromisso\n` +
               `• "configurar" - Configurações`;
    }

    // NOVO: Consulta inteligente de compromissos
    async queryAppointments(userId, question) {
        try {
            console.log(`🔍 Consultando agenda: "${question}"`);
            
            const appointments = this.db.getUserAppointments(userId, { upcoming: true });
            const todayAppointments = this.db.getUserAppointments(userId, { date: new Date().toISOString().split('T')[0] });
            
            const appointmentData = {
                total: appointments.length,
                today: todayAppointments.length,
                upcoming: appointments.slice(0, 5).map(app => ({
                    title: app.title,
                    date: new Date(app.date).toLocaleDateString('pt-BR'),
                    time: new Date(app.date).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }),
                    location: app.location,
                    id: app.id
                })),
                todayDetails: todayAppointments.map(app => ({
                    title: app.title,
                    time: new Date(app.date).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }),
                    location: app.location
                }))
            };

            return appointmentData;
            
        } catch (error) {
            console.error('❌ Erro na consulta:', error);
            return null;
        }
    }

    // NOVO: Busca compromisso específico por termos
    async findAppointmentByQuery(userId, query) {
        const appointments = this.db.getUserAppointments(userId, { upcoming: true });
        const today = new Date().toISOString().split('T')[0];
        
        const queryLower = query.toLowerCase();
        
        let matches = appointments.filter(app => 
            app.title.toLowerCase().includes(queryLower)
        );
        
        if (matches.length === 0) {
            matches = appointments.filter(app => {
                const appDate = new Date(app.date);
                const dateStr = appDate.toLocaleDateString('pt-BR').toLowerCase();
                const timeStr = appDate.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }).toLowerCase();
                
                return dateStr.includes(queryLower) || timeStr.includes(queryLower);
            });
        }
        
        if (queryLower.includes('hoje')) {
            matches = this.db.getUserAppointments(userId, { date: today });
        }
        
        return matches.slice(0, 3);
    }

    // NOVO: Formata resposta natural sobre compromissos
    formatAppointmentResponse(appointments, context = '') {
        if (appointments.length === 0) {
            return "Não encontrei nenhum compromisso com essas informações.";
        }

        if (appointments.length === 1) {
            const app = appointments[0];
            const date = new Date(app.date);
            
            let response = `📅 *${app.title}*\n`;
            response += `⏰ *Horário:* ${date.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}\n`;
            response += `📅 *Data:* ${date.toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' })}\n`;
            
            if (app.location) {
                response += `📍 *Local:* ${app.location}\n`;
            }
            
            if (app.description) {
                response += `📝 *Detalhes:* ${app.description}\n`;
            }
            
            return response;
        } else {
            let response = `Encontrei ${appointments.length} compromissos:\n\n`;
            
            appointments.forEach((app, index) => {
                const date = new Date(app.date);
                response += `${index + 1}. *${app.title}*\n`;
                response += `   ⏰ ${date.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })} - ${date.toLocaleDateString('pt-BR')}\n`;
                
                if (app.location) {
                    response += `   📍 ${app.location}\n`;
                }
                
                response += '\n';
            });
            
            return response;
        }
    }

    startReminderService(botInstance) {
        if (this.reminderInterval) {
            clearInterval(this.reminderInterval);
        }

        this.reminderInterval = setInterval(async () => {
            await this.checkAndSendReminders(botInstance);
        }, 60000);

        console.log('🔔 Serviço de lembretes iniciado');
    }

    async checkAndSendReminders(botInstance) {
        try {
            const pendingReminders = this.db.getPendingReminders();
            
            for (const reminder of pendingReminders) {
                const appointment = this.db.data.appointments[reminder.appointmentId];
                
                if (appointment && appointment.status === 'agendado') {
                    await this.sendReminder(botInstance, reminder, appointment);
                    this.db.markReminderSent(reminder.id);
                }
            }
        } catch (error) {
            console.error('❌ Erro no serviço de lembretes:', error);
        }
    }

    async sendReminder(botInstance, reminder, appointment) {
        try {
            const date = new Date(appointment.date);
            const user = this.db.getUser(reminder.userId);
            
            const message = `🔔 *LEMBRETE DE COMPROMISSO!*\n\n` +
                           `*${appointment.title}*\n` +
                           `⏰ *Horário:* ${date.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}\n` +
                           `📅 *Data:* ${date.toLocaleDateString('pt-BR')}\n` +
                           `📍 *Local:* ${appointment.location || 'Não informado'}\n` +
                           `📝 *Descrição:* ${appointment.description || 'Nenhuma'}\n\n` +
                           `💡 Não se atrase!`;
            
            await botInstance.sock.sendMessage(reminder.userId, { text: message });
            console.log(`✅ Lembrete enviado para ${reminder.userId}: ${appointment.title}`);
            
        } catch (error) {
            console.error(`❌ Erro ao enviar lembrete para ${reminder.userId}:`, error);
        }
    }

    stopReminderService() {
        if (this.reminderInterval) {
            clearInterval(this.reminderInterval);
            this.reminderInterval = null;
        }
        console.log('🔔 Serviço de lembretes parado');
    }
}

class MessageProcessor {
    constructor() {
        this.ollama = new OllamaClient();
        this.appointmentManager = new AppointmentManager(this.ollama);
        this.conversationHistory = new Map();
        this.maxHistoryLength = 8;
        this.isOllamaAvailable = false;
        
        this.initializeOllama();
    }

    async initializeOllama() {
        console.log('🚀 Inicializando processador de mensagens...');
        this.isOllamaAvailable = await this.ollama.initialize();
        
        if (this.isOllamaAvailable) {
            console.log('✅ Ollama integrado com sucesso!');
        } else {
            console.log('⚠️  Ollama não disponível - usando modo fallback');
        }
    }

    getBotContext() {
        return `Você é uma secretária pessoal inteligente. 
Responda em português de forma clara, natural e educada.
Seja conciso e útil.
Use emojis ocasionalmente.
Se o usuário mencionar algo sobre agendamentos, reuniões, compromissos, datas ou horários, 
ajude com o sistema de agenda.`;
    }

    addToHistory(userId, role, message) {
        if (!this.conversationHistory.has(userId)) {
            this.conversationHistory.set(userId, []);
        }

        const history = this.conversationHistory.get(userId);
        history.push({ role, message, timestamp: new Date() });

        if (history.length > this.maxHistoryLength) {
            history.shift();
        }
    }

    getFormattedHistory(userId) {
        const history = this.conversationHistory.get(userId) || [];
        return history.map(entry => 
            `${entry.role === 'Usuário' ? 'Usuário' : 'Assistente'}: ${entry.message}`
        ).join('\n');
    }

    async processMessage(userId, userMessage) {
        try {
            console.log(`🤖 Processando: "${userMessage}"`);

            // PRIMEIRO: Verifica se é pergunta sobre agenda/existente
            const appointmentQueryResponse = await this.handleAppointmentQueries(userId, userMessage);
            if (appointmentQueryResponse) {
                this.addToHistory(userId, 'Usuário', userMessage);
                this.addToHistory(userId, 'Assistente', appointmentQueryResponse);
                return appointmentQueryResponse;
            }

            // SEGUNDO: Verifica se é comando de agenda (criar/editar)
            const isAboutScheduling = await this.isAboutScheduling(userMessage);
            
            if (isAboutScheduling) {
                console.log('📅 Detectado: mensagem sobre agendamento');
                const appointmentResponse = await this.handleAppointmentCommands(userId, userMessage);
                if (appointmentResponse) {
                    this.addToHistory(userId, 'Usuário', userMessage);
                    this.addToHistory(userId, 'Assistente', appointmentResponse);
                    return appointmentResponse;
                }
            }

            // TERCEIRO: Se não for sobre agenda, usa IA normal
            this.addToHistory(userId, 'Usuário', userMessage);

            let aiResponse;

            if (this.isOllamaAvailable) {
                const appointmentContext = await this.getAppointmentContext(userId);
                const historyContext = this.getFormattedHistory(userId);
                const systemContext = this.getBotContext();
                
                const fullContext = `${systemContext}\n\n${appointmentContext}\n\nHistórico:\n${historyContext}\n\nResponda à última mensagem:`;

                aiResponse = await this.ollama.generateResponse(userMessage, fullContext);
            } else {
                aiResponse = this.ollama.getFallbackResponse(userMessage);
            }

            this.addToHistory(userId, 'Assistente', aiResponse);
            return aiResponse;

        } catch (error) {
            console.error('❌ Erro no processamento:', error.message);
            return this.ollama.getFallbackResponse(userMessage);
        }
    }

    // NOVO: Manipula consultas sobre compromissos existentes
    async handleAppointmentQueries(userId, userMessage) {
        const message = userMessage.toLowerCase().trim();
        
        const queryKeywords = [
            'que horas', 'qual horário', 'quando é', 'quando sera', 'quando será',
            'minha reunião', 'meu compromisso', 'minha consulta', 'meu encontro',
            'lembrar', 'lembrete', 'confirmar', 'verificar', 'checar',
            'hoje tenho', 'amanhã tenho', 'que tenho', 'compromissos',
            'o que tenho', 'minha agenda', 'agenda de hoje'
        ];

        const isQuery = queryKeywords.some(keyword => message.includes(keyword));
        
        if (isQuery) {
            console.log('🔍 Detectada consulta sobre agenda');
            
            const relevantAppointments = await this.appointmentManager.findAppointmentByQuery(userId, message);
            
            if (relevantAppointments.length > 0) {
                const response = this.appointmentManager.formatAppointmentResponse(relevantAppointments, message);
                return `✅ ${response}`;
            } else {
                const appointments = this.appointmentManager.db.getUserAppointments(userId, { upcoming: true });
                
                if (appointments.length === 0) {
                    return "📅 Você não tem nenhum compromisso agendado no momento. Quer marcar algum?";
                } else {
                    return "🤔 Não encontrei um compromisso específico com essas informações. Você tem estes compromissos:\n\n" + 
                           this.appointmentManager.formatAppointmentResponse(appointments.slice(0, 3));
                }
            }
        }

        return null;
    }

    // NOVO: Adiciona contexto da agenda para a IA
    async getAppointmentContext(userId) {
        try {
            const appointments = this.appointmentManager.db.getUserAppointments(userId, { upcoming: true });
            const todayAppointments = this.appointmentManager.db.getUserAppointments(userId, { 
                date: new Date().toISOString().split('T')[0] 
            });

            if (appointments.length === 0) {
                return "O usuário não tem compromissos agendados.";
            }

            let context = "INFORMAÇÕES DA AGENDA DO USUÁRIO:\n\n";
            
            if (todayAppointments.length > 0) {
                context += "COMPROMISSOS DE HOJE:\n";
                todayAppointments.forEach(app => {
                    const date = new Date(app.date);
                    context += `- ${app.title} às ${date.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}\n`;
                    if (app.location) context += `  Local: ${app.location}\n`;
                });
                context += "\n";
            }

            if (appointments.length > 0) {
                context += "PRÓXIMOS COMPROMISSOS:\n";
                appointments.slice(0, 3).forEach(app => {
                    const date = new Date(app.date);
                    context += `- ${app.title} (${date.toLocaleDateString('pt-BR')} às ${date.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })})\n`;
                });
            }

            return context;

        } catch (error) {
            console.error('Erro ao gerar contexto da agenda:', error);
            return "";
        }
    }

    // ATUALIZADO: Agora inclui consultas
    async isAboutScheduling(message) {
        const schedulingKeywords = [
            'agendar', 'marcar', 'reunião', 'reuniao', 'compromisso', 'encontro',
            'consulta', 'horário', 'horario', 'data', 'dia', 'hora', 'às', 'as',
            'segunda', 'terça', 'terca', 'quarta', 'quinta', 'sexta', 'sábado', 'sabado',
            'domingo', 'hoje', 'amanhã', 'amanha', 'semana', 'próximo', 'proximo',
            'cancelar', 'desmarcar', 'remarcar', 'alterar'
        ];

        const hasKeywords = schedulingKeywords.some(keyword => 
            message.toLowerCase().includes(keyword)
        );

        if (hasKeywords) return true;

        if (this.isOllamaAvailable) {
            try {
                const classificationPrompt = `Classifique se esta mensagem em português é sobre AGENDAR, CANCELAR ou ALTERAR compromissos (não sobre consultar).

Mensagem: "${message}"

Responda APENAS com "SIM" ou "NÃO", sem explicações.`;

                const response = await this.ollama.generateResponse(classificationPrompt, '');
                return response.trim().toUpperCase() === 'SIM';
            } catch (error) {
                console.error('Erro na classificação IA:', error);
            }
        }

        return false;
    }

    async handleAppointmentCommands(userId, userMessage) {
        const user = this.appointmentManager.db.getUser(userId);
        
        if (user && user.currentAction) {
            if (user.currentAction === 'creating_appointment') {
                return await this.appointmentManager.handleAppointmentCreation(userId, userMessage);
            }
            else if (user.currentAction === 'cancelling_appointment') {
                return await this.appointmentManager.handleCancellation(userId, userMessage);
            }
        }

        if (this.appointmentManager.looksLikeAppointmentCreation(userMessage)) {
            const result = await this.appointmentManager.createAppointmentFromNaturalLanguage(userId, userMessage);
            if (result.success) {
                return result.message;
            }
        }

        return await this.appointmentManager.processAppointmentCommand(userId, userMessage);
    }

    clearUserHistory(userId) {
        this.conversationHistory.delete(userId);
        console.log(`🧹 Histórico limpo para: ${userId}`);
    }

    getStats() {
        const ollamaStatus = this.ollama.getStatus();
        const dbStats = this.appointmentManager.db.getStats();
        
        return {
            totalUsers: this.conversationHistory.size,
            totalMessages: Array.from(this.conversationHistory.values())
                .reduce((sum, history) => sum + history.length, 0),
            ollamaAvailable: this.isOllamaAvailable,
            currentModel: ollamaStatus.model,
            availableModels: ollamaStatus.availableModels,
            appointments: dbStats
        };
    }

    async restartOllama() {
        console.log('🔄 Reinicializando Ollama...');
        this.isOllamaAvailable = await this.ollama.initialize();
        return this.isOllamaAvailable;
    }

    startReminderService(botInstance) {
        this.appointmentManager.startReminderService(botInstance);
    }

    stopReminderService() {
        this.appointmentManager.stopReminderService();
    }
}

export default MessageProcessor;