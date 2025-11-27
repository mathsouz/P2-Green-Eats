// Importações do Firebase SDK
import { initializeApp } from "https://www.gstatic.com/firebasejs/11.6.1/firebase-app.js";
import { getAuth, signInAnonymously, signInWithCustomToken, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/11.6.1/firebase-auth.js";
import { getFirestore, collection, addDoc, onSnapshot, deleteDoc, doc, setLogLevel, updateDoc } from "https://www.gstatic.com/firebasejs/11.6.1/firebase-firestore.js";

// Variáveis Globais do Ambiente
const appId = typeof __app_id !== 'undefined' ? __app_id : 'default-greeneats-app';
const firebaseConfig = typeof __firebase_config !== 'undefined' ? JSON.parse(__firebase_config) : {};
const authToken = typeof __initial_auth_token !== 'undefined' ? __initial_auth_token : null;
const isFirebaseConfigured = Object.keys(firebaseConfig).length > 0;
const collectionPath = `artifacts/${appId}/public/data/produtos`;

// Elementos DOM
const productForm = document.getElementById('product-form');
const productList = document.getElementById('product-list');
const validationFeedback = document.getElementById('validation-feedback');
const userInfoSpan = document.getElementById('user-info');
const loadingMessage = document.getElementById('loading-message');
const deleteModal = document.getElementById('delete-modal');
const confirmDeleteButton = document.getElementById('confirm-delete');
const cancelDeleteButton = document.getElementById('cancel-delete');
const modalProductTitle = document.getElementById('modal-product-title');
const updateModal = document.getElementById('update-modal');
const updateProductTitle = document.getElementById('update-product-title');
const updateQuantityInput = document.getElementById('update-quantity');
const confirmUpdateButton = document.getElementById('confirm-update');
const cancelUpdateButton = document.getElementById('cancel-update');
const updateFeedback = document.getElementById('update-feedback');

let db, auth, userId = null;
let dataProvider = null;
let unsubscribeRealtime = null;

// Configuração e Inicialização do Firebase
async function initializeFirebase() {
    try {
        if (!isFirebaseConfigured) {
            throw new Error("Configuração do Firebase não encontrada.");
        }

        setLogLevel('debug');

        const app = initializeApp(firebaseConfig);
        db = getFirestore(app);
        auth = getAuth(app);

        await new Promise((resolve) => {
            const unsubscribe = onAuthStateChanged(auth, async (user) => {
                unsubscribe();
                if (user) {
                    userId = user.uid;
                    userInfoSpan.textContent = `Usuário ID: ${userId}`;
                    resolve();
                } else if (authToken) {
                    await signInWithCustomToken(auth, authToken);
                    userId = auth.currentUser.uid;
                    userInfoSpan.textContent = `Usuário ID: ${userId}`;
                    resolve();
                } else {
                    await signInAnonymously(auth);
                    userId = auth.currentUser.uid;
                    userInfoSpan.textContent = `Usuário ID: ${userId} (Anônimo)`;
                    resolve();
                }
            });
        });

        dataProvider = createFirestoreDataProvider();
        setupRealtimeListener();

    } catch (error) {
        console.error("Erro na inicialização do Firebase ou autenticação:", error);
        userInfoSpan.textContent = `ERRO: ${error.message.substring(0, 30)}...`;
        loadingMessage.textContent = "Erro ao conectar ao serviço de dados.";
        throw error;
    }
}

function initializeMockMode(reason = 'Configuração ausente') {
    console.warn(`Inicializando modo local: ${reason}`);
    userId = 'usuario-local';
    userInfoSpan.textContent = `Modo local ativo (${userId})`;
    loadingMessage.textContent = "Carregando dados locais...";
    dataProvider = createLocalDataProvider();
    setupRealtimeListener();
}

function createFirestoreDataProvider() {
    const productsRef = collection(db, collectionPath);
    return {
        add: (productData) => addDoc(productsRef, productData),
        subscribe: (onData, onError) => onSnapshot(
            productsRef,
            (snapshot) => {
                const entries = snapshot.docs.map(docSnapshot => ({
                    id: docSnapshot.id,
                    data: docSnapshot.data()
                }));
                onData(entries);
            },
            onError
        ),
        delete: (docId) => deleteDoc(doc(db, collectionPath, docId)),
        updateQuantity: (docId, quantity) => updateDoc(doc(db, collectionPath, docId), {
            quantidade: quantity,
            updatedAt: Date.now()
        })
    };
}

function createLocalDataProvider() {
    const storageKey = `greeneats-${appId}-produtos`;
    let records = [];

    try {
        const saved = localStorage.getItem(storageKey);
        records = saved ? JSON.parse(saved) : [];
    } catch (error) {
        console.warn("Não foi possível carregar dados locais:", error);
        records = [];
    }

    const listeners = new Set();

    function persist() {
        try {
            localStorage.setItem(storageKey, JSON.stringify(records));
        } catch (error) {
            console.warn("Falha ao salvar no localStorage:", error);
        }
    }

    function emit() {
        const payload = records.map(record => ({
            id: record.id,
            data: { ...record.data }
        }));
        listeners.forEach(listener => listener(payload));
    }

    return {
        add: async (productData) => {
            const id = (crypto?.randomUUID?.() || `${Date.now()}-${Math.random()}`).replace(/\./g, '');
            records.push({
                id,
                data: {
                    ...productData,
                    createdAt: Date.now()
                }
            });
            persist();
            emit();
        },
        subscribe: (onData) => {
            listeners.add(onData);
            onData(records.map(record => ({
                id: record.id,
                data: { ...record.data }
            })));
            return () => listeners.delete(onData);
        },
        delete: async (docId) => {
            records = records.filter(record => record.id !== docId);
            persist();
            emit();
        },
        updateQuantity: async (docId, quantity) => {
            records = records.map(record => record.id === docId ? {
                ...record,
                data: {
                    ...record.data,
                    quantidade: quantity,
                    updatedAt: Date.now()
                }
            } : record);
            persist();
            emit();
        }
    };
}

function validarProduto(product) {
    const errors = [];
    const categoriasPermitidas = ['Fruta', 'Legume', 'Verdura'];

    if (product.preco <= 0) {
        errors.push("O preço deve ser maior que zero (R$ 0,01 ou mais).");
    }

    if (!Number.isInteger(product.quantidade) || product.quantidade <= 0) {
        errors.push("A quantidade deve ser um número inteiro positivo.");
    }

    if (product.titulo.length < 5) {
        errors.push("O título do produto deve ter no mínimo 5 caracteres.");
    }

    if (!categoriasPermitidas.includes(product.categoria)) {
        errors.push(`A categoria deve ser: ${categoriasPermitidas.join(', ')}.`);
    }

    return errors;
}

async function cadastrarProduto(event) {
    event.preventDefault();

    const productData = {
        titulo: document.getElementById('titulo').value.trim(),
        preco: parseFloat(document.getElementById('preco').value),
        quantidade: parseInt(document.getElementById('quantidade').value, 10),
        categoria: document.getElementById('categoria').value,
        descricao: document.getElementById('descricao').value.trim(),
        userId: userId
    };

    const errors = validarProduto(productData);

    if (errors.length > 0) {
        validationFeedback.className = 'text-sm p-3 rounded-lg bg-red-100 text-red-700';
        validationFeedback.innerHTML = `<strong>Erros de Validação:</strong><ul>${errors.map(e => `<li>- ${e}</li>`).join('')}</ul>`;
        validationFeedback.style.display = 'block';
        return;
    }

    validationFeedback.style.display = 'none';

    try {
        if (!dataProvider) {
            throw new Error("Serviço de dados indisponível.");
        }
        await dataProvider.add(productData);

        validationFeedback.className = 'text-sm p-3 rounded-lg bg-green-100 text-green-700';
        validationFeedback.textContent = "Produto cadastrado com sucesso!";
        validationFeedback.style.display = 'block';
        productForm.reset();
        setTimeout(() => validationFeedback.style.display = 'none', 3000);

    } catch (error) {
        console.error("Erro ao cadastrar produto:", error);
        validationFeedback.className = 'text-sm p-3 rounded-lg bg-red-100 text-red-700';
        validationFeedback.textContent = `Erro no cadastro: ${error.message}`;
        validationFeedback.style.display = 'block';
    }
}

function setupRealtimeListener() {
    if (!dataProvider || !userId) {
        console.error("Serviço de dados ou usuário não estão prontos.");
        return;
    }

    if (unsubscribeRealtime) {
        unsubscribeRealtime();
    }

    unsubscribeRealtime = dataProvider.subscribe((entries) => {
        renderProductList(entries);
    }, (error) => {
        console.error("Erro ao buscar dados em tempo real:", error);
        productList.innerHTML = `<p class="text-red-500 p-4 border rounded-lg bg-red-50">Erro ao carregar a lista de produtos: ${error.message}</p>`;
    });
}

function renderProductList(entries) {
    loadingMessage.style.display = 'none';
    productList.innerHTML = '';

    if (!entries.length) {
        productList.innerHTML = '<p class="text-gray-500 p-4 border rounded-lg bg-white">Nenhum produto cadastrado ainda.</p>';
        return;
    }

    entries.forEach(({ id: docId, data: product }) => {
        const isOwner = product.userId === userId;
        const productCard = document.createElement('div');
        productCard.className = 'card-product bg-white p-4 rounded-xl shadow-md border border-gray-100 flex justify-between items-start space-x-4';
        const ownerActions = `
            <div class="flex flex-col space-y-2">
                <button data-doc-id="${docId}" data-title="${product.titulo}" data-current-qty="${Number(product.quantidade || 0)}"
                    class="edit-stock-btn bg-yellow-500 text-white px-3 py-2 rounded-full hover:bg-yellow-600 transition duration-150 shadow-md text-sm"
                    title="Atualizar estoque">
                    Atualizar
                </button>
                <button data-doc-id="${docId}" data-title="${product.titulo}"
                    class="delete-btn bg-red-500 text-white p-2 rounded-full hover:bg-red-600 transition duration-150 shadow-md"
                    title="Apagar Produto">
                    <svg xmlns="http://www.w3.org/2000/svg" class="h-5 w-5" viewBox="0 0 20 20" fill="currentColor">
                        <path fill-rule="evenodd" d="M9 2a1 1 0 00-.894.553L7.382 4H4a1 1 0 000 2v10a2 2 0 002 2h8a2 2 0 002-2V6a1 1 0 100-2h-3.382l-.724-1.447A1 1 0 0011 2H9zM7 8a1 1 0 012 0v6a1 1 0 11-2 0V8zm4 0a1 1 0 10-2 0v6a1 1 0 102 0V8z" clip-rule="evenodd" />
                    </svg>
                </button>
            </div>
        `;

        productCard.innerHTML = `
            <div>
                <p class="text-sm font-medium ${isOwner ? 'text-green-600' : 'text-gray-500'}">
                    Cadastrado por: ${product.userId ? `${product.userId.substring(0, 8)}...` : 'local'} ${isOwner ? '(Você)' : ''}
                </p>
                <h3 class="text-xl font-bold text-gray-900 mt-1">${product.titulo}</h3>
                <p class="text-green-700 font-semibold mt-1">R$ ${Number(product.preco).toFixed(2)}</p>
                <p class="text-sm text-gray-700">Estoque: ${Number(product.quantidade || 0)} unidade(s)</p>
                <p class="text-sm text-gray-600">${product.descricao || ''}</p>
                <span class="inline-block mt-2 px-3 py-1 text-xs font-semibold text-green-800 bg-green-200 rounded-full">${product.categoria}</span>
            </div>
            ${isOwner ? ownerActions : ''}
        `;
        productList.appendChild(productCard);
    });

    document.querySelectorAll('.delete-btn').forEach(button => {
        button.addEventListener('click', (e) => {
            const docId = e.currentTarget.getAttribute('data-doc-id');
            const title = e.currentTarget.getAttribute('data-title');
            openDeleteModal(docId, title);
        });
    });

    document.querySelectorAll('.edit-stock-btn').forEach(button => {
        button.addEventListener('click', (e) => {
            const docId = e.currentTarget.getAttribute('data-doc-id');
            const title = e.currentTarget.getAttribute('data-title');
            const currentQty = parseInt(e.currentTarget.getAttribute('data-current-qty'), 10) || 0;
            openUpdateModal(docId, title, currentQty);
        });
    });
}

function openDeleteModal(docId, title) {
    modalProductTitle.textContent = title;
    confirmDeleteButton.setAttribute('data-doc-id', docId);
    deleteModal.classList.remove('hidden');
}

function closeDeleteModal() {
    deleteModal.classList.add('hidden');
    confirmDeleteButton.removeAttribute('data-doc-id');
    modalProductTitle.textContent = '';
}

cancelDeleteButton.addEventListener('click', closeDeleteModal);

function openUpdateModal(docId, title, currentQuantity) {
    updateProductTitle.textContent = title;
    updateQuantityInput.value = Number(currentQuantity || 0);
    confirmUpdateButton.setAttribute('data-doc-id', docId);
    updateFeedback.classList.add('hidden');
    updateFeedback.textContent = '';
    updateModal.classList.remove('hidden');
    setTimeout(() => updateQuantityInput.focus(), 0);
}

function closeUpdateModal() {
    updateModal.classList.add('hidden');
    confirmUpdateButton.removeAttribute('data-doc-id');
    updateProductTitle.textContent = '';
    updateQuantityInput.value = '';
    updateFeedback.classList.add('hidden');
    updateFeedback.textContent = '';
}

cancelUpdateButton.addEventListener('click', closeUpdateModal);

confirmDeleteButton.addEventListener('click', async (e) => {
    const docId = e.currentTarget.getAttribute('data-doc-id');
    closeDeleteModal();

    if (!docId) return;

    try {
        if (!dataProvider) {
            throw new Error("Serviço de dados indisponível.");
        }
        await dataProvider.delete(docId);
    } catch (error) {
        console.error("Erro ao excluir produto:", error);
    }
});

confirmUpdateButton.addEventListener('click', async () => {
    const docId = confirmUpdateButton.getAttribute('data-doc-id');
    const newQuantity = parseInt(updateQuantityInput.value, 10);

    if (!docId) {
        return;
    }

    if (!Number.isInteger(newQuantity) || newQuantity <= 0) {
        updateFeedback.textContent = "Informe uma quantidade inteira positiva.";
        updateFeedback.classList.remove('hidden');
        updateQuantityInput.focus();
        return;
    }

    try {
        if (!dataProvider) {
            throw new Error("Serviço de dados indisponível.");
        }
        await dataProvider.updateQuantity(docId, newQuantity);
        closeUpdateModal();
    } catch (error) {
        console.error("Erro ao atualizar estoque:", error);
        updateFeedback.textContent = `Erro ao atualizar estoque: ${error.message}`;
        updateFeedback.classList.remove('hidden');
    }
});

productForm.addEventListener('submit', cadastrarProduto);

window.onload = async () => {
    if (isFirebaseConfigured) {
        try {
            await initializeFirebase();
            return;
        } catch (error) {
            initializeMockMode(error.message);
        }
    } else {
        initializeMockMode();
    }
};

