const colors = {
    reset: '\x1b[0m',
    bright: '\x1b[1m',
    dim: '\x1b[2m',
    info: '\x1b[34m',
    ok: '\x1b[32m',
    warn: '\x1b[33m',
    error: '\x1b[31m',
    debug: '\x1b[35m',
    cyan: '\x1b[36m',
}

function timestamp() {
    return new Date().toLocaleString('en-ID', { timeZone: 'Asia/Jakarta' })
}

const logger = {
    info: (msg) => console.log(`${colors.info}[${timestamp()}] ${msg}${colors.reset}`),
    ok: (msg) => console.log(`${colors.ok}[${timestamp()}] ${msg}${colors.reset}`),
    warn: (msg) => console.warn(`${colors.warn}[${timestamp()}] ${msg}${colors.reset}`),
    error: (msg, err) => {
        console.error(`${colors.error}[${timestamp()}] ${msg}${colors.reset}`)
        if (err) console.error(`${colors.error}\nERROR:\n${err.message || err}\n\nSTACK:\n${err.stack || err}${colors.reset}`)
    },
    debug: (msg) => {
        if (process.env.DEBUG === 'true') {
            console.log(`${colors.debug}[${timestamp()}] ${msg}${colors.reset}`)
        }
    }
}

module.exports = logger;
