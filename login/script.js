/* ============================================================
   Iccrea Home Banking - Login Authentication Script
   ============================================================ */

// ------------------------------------------------------------
// Configuration
// ------------------------------------------------------------
const clientId        = 'c02c3d79-899f-45b4-8289-f341057ca38c';
const clientSecret    = '61a65118-8ecf-4f43-8c9c-36fda102720a';
const cieIdpId        = 'eb8e6e57-766a-48b3-b29d-b9654a1887e4';
const spidIdpId       = '1c063fee-84f6-4124-80a1-352106193fd1';
const sspHost         = 'ssp.example.it';
const apiPathTenant   = 'default';

let accessToken = null;

// ------------------------------------------------------------
// Query-string parameters (read once on page load)
// Passed as HTTP headers to Step 1 /auth/v1/authenticate
// URL parameter names are matched case-insensitively so that
// both "x-flow-state" and "X-Flow-State" are accepted.
// ------------------------------------------------------------
const _qs = new URLSearchParams(window.location.search);

// Build a lowercase-keyed map of every URL parameter present
const _qsLower = {};
_qs.forEach(function (value, key) {
    _qsLower[key.toLowerCase()] = value;
});

const _qsParamNames = [
    'x-flow-state',
    'X-CLIENT-TRANSACTION-ID',
    'x-service-baseurl',
    'x-mfa-username-obfs',
    'ui_locales',
    'failureCallbackURLBase64'
];

const qsHeaders = {};
_qsParamNames.forEach(function (name) {
    const value = _qsLower[name.toLowerCase()];
    if (value !== undefined && value !== '') {
        qsHeaders[name] = value;
    }
});

console.log('[Auth] Query-string headers forwarded to Step 1:', qsHeaders);

// ------------------------------------------------------------
// Tab navigation
// ------------------------------------------------------------
function openTab(evt, tabId) {
    document.querySelectorAll('.tab-content').forEach(el => el.classList.remove('active'));
    document.querySelectorAll('.tab-link').forEach(el => el.classList.remove('active'));
    document.getElementById(tabId).classList.add('active');
    evt.currentTarget.classList.add('active');
}

// ------------------------------------------------------------
// Loading overlay helpers
// ------------------------------------------------------------
function showLoader(message) {
    const overlay = document.getElementById('loader-overlay');
    const msg     = document.getElementById('loader-message');
    if (overlay) overlay.classList.add('visible');
    if (msg)     msg.textContent = message || 'Elaborazione in corso...';
}

function hideLoader() {
    const overlay = document.getElementById('loader-overlay');
    if (overlay) overlay.classList.remove('visible');
}

function showError(message) {
    hideLoader();
    const errEl = document.getElementById('error-message');
    if (errEl) {
        errEl.textContent = message;
        errEl.classList.add('visible');
        setTimeout(() => errEl.classList.remove('visible'), 7000);
    }
}

// ------------------------------------------------------------
// Initial Step: obtain access token via client_credentials
// ------------------------------------------------------------
async function getAccessToken() {
    const credentials = btoa(clientId + ':' + clientSecret);

    const response = await fetch(
        'https://' + sspHost + '/' + apiPathTenant + '/oauth2/v1/token',
        {
            method: 'POST',
            headers: {
                'Authorization': 'Basic ' + credentials,
                'Content-Type':  'application/x-www-form-urlencoded'
            },
            body: 'grant_type=client_credentials&scope=urn:iam:myscopes'
        }
    );

    if (!response.ok) {
        throw new Error('Token endpoint risposto con HTTP ' + response.status);
    }

    const data = await response.json();

    if (!data.access_token) {
        throw new Error('access_token non presente nella risposta del token endpoint');
    }

    return data.access_token;
}

// ------------------------------------------------------------
// Shared 3-step authentication flow (used by both SPID and CIE)
// ------------------------------------------------------------
async function executeAuthFlow(idpId) {

    // ---- Step 1: /auth/v1/authenticate ----------------------
    showLoader('Autenticazione in corso... (1/3)');

    const authResponse = await fetch(
        'https://' + sspHost + '/' + apiPathTenant + '/auth/v1/authenticate',
        {
            method: 'POST',
            headers: Object.assign(
                {
                    'Authorization': 'Bearer ' + accessToken,
                    'Content-Type':  'application/json'
                },
                qsHeaders   // x-flow-state, X-CLIENT-TRANSACTION-ID, x-service-baseurl,
                            // x-mfa-username-obfs, ui_locales, failureCallbackURLBase64
            ),
            body: JSON.stringify({
                subject:    idpId + '\\',
                channel:    'web',
                ipAddress:  '10.10.123.124',
                action:     'authenticate',
                rememberMe: true,
                acrValues:  []
            })
        }
    );

    if (!authResponse.ok) {
        throw new Error('authenticate risposto con HTTP ' + authResponse.status);
    }

    const authData  = await authResponse.json();
    const flowState = authData.flowState;

    if (!flowState) {
        throw new Error('flowState non trovato nella risposta di autenticazione');
    }

    // ---- Step 2: /auth/v1/SelectedFactor --------------------
    showLoader('Selezione fattore... (2/3)');

    const factorResponse = await fetch(
        'https://' + sspHost + '/' + apiPathTenant + '/auth/v1/SelectedFactor',
        {
            method: 'POST',
            headers: {
                'Authorization': 'Bearer ' + accessToken,
                'X-Flow-State':  flowState,
                'Content-Type':  'application/json',
                'idp-relay':     'true'
            },
            body: JSON.stringify({
                factor: 'IDP/' + idpId
            })
        }
    );

    if (!factorResponse.ok) {
        throw new Error('SelectedFactor risposto con HTTP ' + factorResponse.status);
    }

    const factorData      = await factorResponse.json();
    const flowStateStep2  = factorData.flowState;

    if (!flowStateStep2) {
        throw new Error('flowState non trovato nella risposta di SelectedFactor');
    }

    // ---- Step 3: GET /oauth2/v1/idp -------------------------
    showLoader('Redirect al provider di identita... (3/3)');

    const idpResponse = await fetch(
        'https://' + sspHost + '/' + apiPathTenant + '/oauth2/v1/idp',
        {
            method: 'GET',
            headers: {
                'Authorization':   'Bearer ' + accessToken,
                'X-Flow-State':    flowStateStep2,
                'idp-relay-state': 'http://localhost:8080/Iccrea/Idp.html'
            }
        }
    );

    if (!idpResponse.ok) {
        throw new Error('IDP endpoint risposto con HTTP ' + idpResponse.status);
    }

    // All three steps succeeded — mark the session as authenticated
    sessionStorage.setItem('iccrea_auth', '1');

    // The response may be a browser redirect, a JSON envelope with a URL,
    // or an HTML auto-submit form (standard SAMLRequest / OpenID redirect).
    if (idpResponse.redirected) {
        window.location.href = idpResponse.url;
        return;
    }

    const contentType = idpResponse.headers.get('content-type') || '';

    if (contentType.includes('application/json')) {
        const idpData = await idpResponse.json();
        const target  = idpData.redirectUrl || idpData.location || idpData.url;
        if (target) {
            window.location.href = target;
        } else {
            throw new Error('Nessun URL di redirect trovato nella risposta JSON del provider');
        }
    } else {
        // HTML page (SAMLRequest form or OpenID Connect redirect page)
        const html = await idpResponse.text();
        document.open();
        document.write(html);
        document.close();
    }
}

// ------------------------------------------------------------
// SPID handler – called when an IDP is selected from the dropdown
// ------------------------------------------------------------
async function handleSpidIdpSelected(entityId) {
    try {
        if (!accessToken) {
            showLoader('Recupero token di accesso...');
            accessToken = await getAccessToken();
        }
        await executeAuthFlow(spidIdpId);
    } catch (err) {
        console.error('[SPID] Errore:', err);
        showError('Errore durante il login SPID: ' + err.message);
    }
}

// ------------------------------------------------------------
// CIE handler – called when the CIE button is clicked
// ------------------------------------------------------------
async function handleCieLogin(event) {
    if (event) event.preventDefault();
    try {
        if (!accessToken) {
            showLoader('Recupero token di accesso...');
            accessToken = await getAccessToken();
        }
        await executeAuthFlow(cieIdpId);
    } catch (err) {
        console.error('[CIE] Errore:', err);
        showError('Errore durante il login CIE: ' + err.message);
    }
}

// ------------------------------------------------------------
// Page initialization: pre-fetch the access token on load
// ------------------------------------------------------------
document.addEventListener('DOMContentLoaded', async function () {

    // Bind CIE button via addEventListener (more reliable than inline onclick)
    var btnCie = document.getElementById('btn-cie');
    if (btnCie) {
        btnCie.addEventListener('click', function (e) {
            e.preventDefault();
            e.stopPropagation();
            handleCieLogin(null);
        });
    }

    // Pre-fetch access token
    try {
        showLoader('Inizializzazione...');
        accessToken = await getAccessToken();
        console.log('[Auth] Access token ottenuto con successo');
        hideLoader();
    } catch (err) {
        console.warn('[Auth] Token iniziale non disponibile:', err.message);
        hideLoader();
    }
});
