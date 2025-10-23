class OllamaClient {
    constructor(baseURL = 'http://localhost:11434') {
        this.baseURL = baseURL;
        this.model = 'gemma3:1b'; // Usando o modelo que você tem
        this.availableModels = [];
    }

    async initialize() {
        try {
            console.log('🔍 Inicializando cliente Ollama...');
            
            // Verifica se o Ollama está rodando
            const isHealthy = await this.healthCheck();
            if (!isHealthy) {
                throw new Error('Ollama não está respondendo. Execute: ollama serve');
            }

            // Carrega modelos disponíveis
            this.availableModels = await this.listModels();
            console.log('📦 Modelos disponíveis:', this.availableModels.map(m => m.name));

            // Verifica se o modelo padrão existe
            if (this.availableModels.length > 0) {
                const hasDefaultModel = this.availableModels.some(m => m.name === this.model);
                if (!hasDefaultModel) {
                    // Usa o primeiro modelo disponível
                    this.model = this.availableModels[0].name;
                    console.log(`🔄 Modelo padrão não encontrado. Usando: ${this.model}`);
                }
                console.log(`✅ Usando modelo: ${this.model}`);
            } else {
                throw new Error('Nenhum modelo encontrado. Execute: ollama pull gemma3:1b');
            }

            console.log('✅ Cliente Ollama inicializado com sucesso');
            return true;

        } catch (error) {
            console.error('❌ Erro na inicialização do Ollama:', error.message);
            return false;
        }
    }

    async generateResponse(prompt, context = '') {
        try {
            // Verifica se está inicializado
            if (this.availableModels.length === 0) {
                const initialized = await this.initialize();
                if (!initialized) {
                    return this.getFallbackResponse(prompt);
                }
            }

            const fullPrompt = context ? 
                `${context}\n\nUsuário: ${prompt}\n\nAssistente:` : 
                `Usuário: ${prompt}\n\nAssistente:`;

            console.log(`🤖 Enviando prompt para Ollama (modelo: ${this.model})...`);
            
            const response = await fetch(`${this.baseURL}/api/generate`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                    model: this.model,
                    prompt: fullPrompt,
                    stream: false,
                    options: {
                        temperature: 0.7,
                        top_p: 0.8,
                        top_k: 40,
                        num_predict: 300,
                    }
                })
            });

            if (!response.ok) {
                const errorText = await response.text();
                console.error(`❌ Erro Ollama ${response.status}:`, errorText);
                
                if (response.status === 404) {
                    throw new Error(`Modelo "${this.model}" não encontrado. Modelos disponíveis: ${this.availableModels.map(m => m.name).join(', ')}`);
                }
                throw new Error(`Erro Ollama: ${response.status} ${response.statusText}`);
            }

            const data = await response.json();
            console.log('✅ Resposta recebida do Ollama');
            return data.response.trim();

        } catch (error) {
            console.error('❌ Erro ao chamar Ollama:', error.message);
            return this.getFallbackResponse(prompt);
        }
    }

    async listModels() {
        try {
            const response = await fetch(`${this.baseURL}/api/tags`);
            if (!response.ok) {
                throw new Error(`HTTP ${response.status}: ${response.statusText}`);
            }
            const data = await response.json();
            return data.models || [];
        } catch (error) {
            console.error('❌ Erro ao listar modelos:', error.message);
            return [];
        }
    }

    async healthCheck() {
        try {
            const response = await fetch(`${this.baseURL}/api/tags`, {
                signal: AbortSignal.timeout(5000)
            });
            return response.ok;
        } catch (error) {
            console.error('❌ Ollama não está acessível:', error.message);
            return false;
        }
    }

    getFallbackResponse(userMessage) {
        const message = userMessage.toLowerCase().trim();
        
        if (message.includes('oi') || message.includes('olá') || message.includes('ola')) {
            return 'Olá! 👋 Como posso ajudá-lo hoje?';
        } else if (message.includes('obrigado') || message.includes('obrigada')) {
            return 'De nada! 😊 Fico feliz em ajudar!';
        } else if (message.includes('tchau') || message.includes('adeus') || message.includes('bye')) {
            return 'Até logo! 👋 Volte sempre!';
        } else if (message.includes('como você está') || message.includes('tudo bem')) {
            return 'Estou bem, obrigado! 😊 Pronto para ajudar!';
        } else if (message.includes('ollama') || message.includes('ia')) {
            return 'No momento estou usando respostas básicas. O serviço de IA precisa ser verificado.';
        } else {
            return 'Desculpe, estou com limitações técnicas no momento. Poderia reformular sua pergunta?';
        }
    }

    setModel(modelName) {
        this.model = modelName;
        console.log(`🔄 Modelo alterado para: ${modelName}`);
    }

    getStatus() {
        return {
            model: this.model,
            availableModels: this.availableModels.map(m => m.name),
            baseURL: this.baseURL,
            isInitialized: this.availableModels.length > 0
        };
    }
}

export default OllamaClient;