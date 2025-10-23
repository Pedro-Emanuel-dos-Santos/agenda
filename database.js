import fs from 'fs';
import path from 'path';

class Database {
    constructor(dbFile = 'agenda_data.json') {
        this.dbFile = dbFile;
        this.data = this.loadData();
    }

    loadData() {
        try {
            if (fs.existsSync(this.dbFile)) {
                const fileData = fs.readFileSync(this.dbFile, 'utf8');
                return JSON.parse(fileData);
            }
        } catch (error) {
            console.error('❌ Erro ao carregar database:', error);
        }

        return {
            users: {},
            appointments: {},
            reminders: {},
            settings: {}
        };
    }

    saveData() {
        try {
            fs.writeFileSync(this.dbFile, JSON.stringify(this.data, null, 2));
            return true;
        } catch (error) {
            console.error('❌ Erro ao salvar database:', error);
            return false;
        }
    }

    getUser(userId) {
        return this.data.users[userId] || null;
    }

    saveUser(userId, userData) {
        if (!this.data.users[userId]) {
            this.data.users[userId] = {
                id: userId,
                name: userData.name || '',
                phone: userId.replace('@s.whatsapp.net', ''),
                created: new Date().toISOString(),
                preferences: {
                    reminderTime: 15,
                    timezone: 'America/Sao_Paulo',
                    language: 'pt'
                }
            };
        }
        
        if (userData.name) this.data.users[userId].name = userData.name;
        if (userData.preferences) {
            this.data.users[userId].preferences = {
                ...this.data.users[userId].preferences,
                ...userData.preferences
            };
        }

        this.saveData();
        return this.data.users[userId];
    }

    createAppointment(userId, appointmentData) {
        const appointmentId = `app_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
        
        const appointment = {
            id: appointmentId,
            userId: userId,
            title: appointmentData.title,
            description: appointmentData.description || '',
            date: appointmentData.date,
            duration: appointmentData.duration || 60,
            participants: appointmentData.participants || [],
            location: appointmentData.location || '',
            category: appointmentData.category || 'geral',
            status: 'agendado',
            created: new Date().toISOString(),
            reminders: []
        };

        this.data.appointments[appointmentId] = appointment;
        this.saveData();
        return appointment;
    }

    getUserAppointments(userId, filters = {}) {
        const appointments = Object.values(this.data.appointments)
            .filter(app => app.userId === userId);

        if (filters.status) {
            return appointments.filter(app => app.status === filters.status);
        }

        if (filters.date) {
            const targetDate = new Date(filters.date).toDateString();
            return appointments.filter(app => 
                new Date(app.date).toDateString() === targetDate
            );
        }

        if (filters.upcoming) {
            const now = new Date();
            return appointments.filter(app => 
                new Date(app.date) > now && app.status === 'agendado'
            ).sort((a, b) => new Date(a.date) - new Date(b.date));
        }

        return appointments.sort((a, b) => new Date(b.date) - new Date(a.date));
    }

    updateAppointment(appointmentId, updates) {
        if (this.data.appointments[appointmentId]) {
            this.data.appointments[appointmentId] = {
                ...this.data.appointments[appointmentId],
                ...updates,
                updated: new Date().toISOString()
            };
            this.saveData();
            return this.data.appointments[appointmentId];
        }
        return null;
    }

    deleteAppointment(appointmentId) {
        if (this.data.appointments[appointmentId]) {
            delete this.data.appointments[appointmentId];
            this.saveData();
            return true;
        }
        return false;
    }

    createReminder(appointmentId, minutesBefore = 15) {
        const appointment = this.data.appointments[appointmentId];
        if (!appointment) return null;

        const reminderTime = new Date(appointment.date);
        reminderTime.setMinutes(reminderTime.getMinutes() - minutesBefore);

        const reminderId = `rem_${Date.now()}`;
        const reminder = {
            id: reminderId,
            appointmentId: appointmentId,
            userId: appointment.userId,
            triggerTime: reminderTime.toISOString(),
            sent: false,
            created: new Date().toISOString()
        };

        this.data.reminders[reminderId] = reminder;
        this.saveData();
        return reminder;
    }

    getPendingReminders() {
        const now = new Date();
        return Object.values(this.data.reminders).filter(reminder => 
            !reminder.sent && new Date(reminder.triggerTime) <= now
        );
    }

    markReminderSent(reminderId) {
        if (this.data.reminders[reminderId]) {
            this.data.reminders[reminderId].sent = true;
            this.data.reminders[reminderId].sentAt = new Date().toISOString();
            this.saveData();
            return true;
        }
        return false;
    }

    getStats(userId = null) {
        const appointments = userId ? 
            this.getUserAppointments(userId) : 
            Object.values(this.data.appointments);

        const now = new Date();
        const upcoming = appointments.filter(app => 
            new Date(app.date) > now && app.status === 'agendado'
        ).length;

        const completed = appointments.filter(app => 
            new Date(app.date) <= now || app.status === 'concluido'
        ).length;

        const cancelled = appointments.filter(app => 
            app.status === 'cancelado'
        ).length;

        return {
            total: appointments.length,
            upcoming,
            completed,
            cancelled,
            users: Object.keys(this.data.users).length
        };
    }
}

export default Database;