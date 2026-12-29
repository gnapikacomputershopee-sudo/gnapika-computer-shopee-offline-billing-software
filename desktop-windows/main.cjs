const { app, BrowserWindow, clipboard, dialog, ipcMain, session, shell } = require('electron')
const { mkdirSync, readFileSync, writeFileSync } = require('node:fs')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const { passwordGate } = require('./password.cjs')
const { desktopInvoiceHtml,websiteInvoiceHtml,desktopServiceSlipHtml,desktopQuotationHtml,desktopDBillHtml } = require('./invoice.cjs')
const { makeBackup } = require('./cloud-backup.cjs')
const { makeFileQueue } = require('./file-queue.cjs')
const { makeOnlineSync } = require('./online-sync.cjs')
const { WEBSITE_URL,websiteOrigin } = require('./website.cjs')
const { openStore } = require('./store.cjs')

let window
let store
let cloudBackup
let fileQueue
let onlineSync
if (!app.isPackaged) {
  app.setPath('userData',path.join(app.getPath('appData'),'gnapika-desk-offline-development'))
}
if (!app.requestSingleInstanceLock()) app.quit()

app.setAppUserModelId('in.gnapika.desk.offline')
app.on('second-instance', () => {
  if (window?.isMinimized()) window.restore()
  window?.focus()
})

app.whenReady().then(() => {
  const dataPath = app.getPath('userData')
  mkdirSync(dataPath, { recursive: true })
  store = openStore(path.join(dataPath, 'accounts.sqlite'))

  session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
  session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] },
    (_request, callback) => callback({ cancel: true }))

  window = new BrowserWindow({
    title: 'Gnapika Desk Offline',
    width: 1280, height: 820, minWidth: 840, minHeight: 610,
    autoHideMenuBar: true,
    backgroundColor: '#edf1f2',
    icon: path.join(__dirname, 'icon.ico'),
    webPreferences: {
      contextIsolation: true, sandbox: true, nodeIntegration: false,
      preload: path.join(__dirname, 'preload.cjs'),
    },
  })
  const contents = window.webContents
  const gate = passwordGate(dataPath)
  const lockedPage = path.join(__dirname,'ui','unlock.html')
  const deskPage = path.join(__dirname,'ui','index.html')
  let unlocked = false
  const printWindows = new Set()
  function lock() {
    if (!unlocked) return
    unlocked = false
    for (const view of printWindows) if (!view.isDestroyed()) view.destroy()
    void window.loadFile(lockedPage)
  }
  contents.on('before-input-event',(event,input)=>{
    if (input.type==='keyDown' && (input.control || input.meta) && input.key.toLowerCase()==='l') {
      event.preventDefault()
      lock()
    }
  })
  const websiteFile = path.join(dataPath,'website.txt')
  function savedWebsite() {
    try { return websiteOrigin(readFileSync(websiteFile,'utf8').trim()) } catch {
      return app.isPackaged ? WEBSITE_URL : 'http://127.0.0.1:8787'
    }
  }
  fileQueue = makeFileQueue(
    dataPath,
    () => cloudBackup?.device(),
    savedWebsite,
    status => { if (!contents.isDestroyed()) contents.send('desk:file-queue-status', status) }
  )
  cloudBackup = makeBackup(store,dataPath,status => {
    if (!contents.isDestroyed()) contents.send('desk:backup-status',status)
  }, fetch, { fileQueue, getApiUrl: savedWebsite })
  cloudBackup.schedule()
  void fileQueue.run()
  onlineSync=makeOnlineSync(dataPath,cloudBackup.device,()=>{
    if (unlocked && !contents.isDestroyed()) contents.send('desk:online-records-changed')
  },fetch,store)
  void onlineSync.run()
  contents.setWindowOpenHandler(() => ({ action: 'deny' }))
  contents.on('will-navigate', event => event.preventDefault())

  const methods = ['products','product','addStock','receive','sell','collect','invoice','register','purchases','customerHistory','dashboard',
    'voucher','sharedVouchers','ledger','staff','saveStaff','attendance','recordAttendance','expenses','expense','records',
    'customers','saveCustomer','suppliers','supplierHistory','purchaseBills','purchaseBill','savePurchase','payPurchase','stockSerial','service','saveService','setServiceStatus','serviceHistory','outboxPending',
    'quotations','quotation','saveQuotation','availableSerials','dBills','saveDBill']
  const mutations = new Set(['product','addStock','receive','sell','collect','voucher','saveStaff','recordAttendance','expense','saveCustomer','savePurchase','payPurchase','saveService','setServiceStatus','saveQuotation','saveDBill'])
  const from = (event,page) => event.sender === contents && event.senderFrame === contents.mainFrame &&
    event.senderFrame.url === pathToFileURL(page).href
  const allowed = event => unlocked && from(event,deskPage)
  const onLockPage = event => !unlocked && from(event,lockedPage)
  ipcMain.handle('desk:password-status',event => onLockPage(event) && gate.status())
  ipcMain.handle('desk:unlock',async (event,input)=>{
    if (!onLockPage(event)) throw new Error('The password screen is unavailable.')
    await gate.authenticate(input)
    if (!onLockPage(event)) return false
    unlocked=true
    setImmediate(()=>void window.loadFile(deskPage))
    return true
  })
  ipcMain.handle('desk:change-password',(event,input)=>{
    if (!allowed(event)) throw new Error('Unlock the desk first.')
    return gate.change(input)
  })
  ipcMain.handle('desk:lock',event=>{ if (allowed(event)) setImmediate(lock) })
  ipcMain.handle('desk:call', (event, method, ...parameters) => {
    if (!allowed(event) || !methods.includes(method)) throw new Error('Unlock the desk to access billing records.')
    const device=cloudBackup.device()?.device
    if (method==='products') return store.sharedFinance.stocks(device,store.products())
    if (method==='sharedVouchers') return store.sharedFinance.vouchers(device)
    const result=method==='voucher' ? store.voucher(parameters[0],device) :
      method==='ledger' ? store.ledger(parameters[0],parameters[1],parameters[2],device) : store[method](...parameters)
    if (mutations.has(method)) cloudBackup.schedule()
    if (mutations.has(method)) void onlineSync.run()
    return result
  })

  ipcMain.handle('desk:cloud-status',event => allowed(event) && cloudBackup.status())
  ipcMain.handle('desk:cloud-pair',(event,code)=>{
    if (!allowed(event)) return false
    const status=cloudBackup.pair(code)
    void onlineSync.run()
    return status
  })
  ipcMain.handle('desk:online-records',(event,kind,filter)=>allowed(event) && onlineSync.list(kind,filter))
  ipcMain.handle('desk:business-records',(event,group,term,page)=>allowed(event) && onlineSync.business.list(group,term,page))
  ipcMain.handle('desk:business-detail',(event,source,kind,key)=>allowed(event) && onlineSync.business.detail(source,kind,key))
  ipcMain.handle('desk:online-invoices',event=>allowed(event) && onlineSync.invoices())
  ipcMain.handle('desk:online-invoice',(event,id)=>allowed(event) && onlineSync.invoice(id))
  ipcMain.handle('desk:online-status',event=>allowed(event) && onlineSync.status())
  ipcMain.handle('desk:online-reconnect',event=>{ if (allowed(event)) { void onlineSync.run(); void fileQueue.run() } })
  ipcMain.handle('desk:cloud-now',event => allowed(event) && cloudBackup.run())
  ipcMain.handle('desk:file-queue-status',event => allowed(event) && fileQueue.status())
  ipcMain.handle('desk:retry-file-uploads',event => allowed(event) && fileQueue.run())
  ipcMain.handle('desk:attach-file', async (event, category, entityType, entityId) => {
    if (!allowed(event)) return false
    const allowedCategories = new Set(['purchase_attachment','repair_attachment'])
    const allowedEntities = new Set(['purchase_receipt','service_job'])
    if (!allowedCategories.has(category) || !allowedEntities.has(entityType) || !entityId) {
      throw new Error('Select a valid attachment type and record.')
    }
    const picked = await dialog.showOpenDialog(window, {
      title: 'Attach file (queued offline if disconnected)',
      properties: ['openFile'],
      filters: [{ name: 'Documents & Images', extensions: ['pdf','jpg','jpeg','png','webp'] }],
    })
    if (picked.canceled || !picked.filePaths?.[0] || !allowed(event)) return false
    const queued = fileQueue.enqueueFile({ category, entityType, entityId, sourcePath: picked.filePaths[0] })
    void fileQueue.run()
    return queued.item
  })
  ipcMain.handle('desk:website-status',event => allowed(event) && savedWebsite())
  ipcMain.handle('desk:save-website',(event,value) => {
    if (!allowed(event)) return false
    const url = websiteOrigin(value)
    writeFileSync(websiteFile,url,{mode:0o600})
    return url
  })
  ipcMain.handle('desk:website',(event, page) => {
    if (!allowed(event)) return false
    const routes = { dashboard:'/dashboard', backups:'/dashboard/settings/backups' }
    return shell.openExternal(savedWebsite() + (Object.hasOwn(routes,page) ? routes[page] : routes.dashboard))
  })
  function paper(id,kind) {
    if (kind==='d-bill') {
      const bill=store.dBill(id)
      return {name:bill.number,html:desktopDBillHtml(bill)}
    }
    if (kind==='quotation') {
      const quotation = store.quotation(id)
      return {name:quotation.reference,html:desktopQuotationHtml(quotation)}
    }
    if (kind==='service') {
      const job = store.service(id)
      return {name:job.reference,html:desktopServiceSlipHtml(job)}
    }
    if (kind==='invoice') {
      const invoice = store.invoice(id)
      return {name:invoice.number,html:desktopInvoiceHtml(invoice)}
    }
    if (kind==='website-invoice') {
      const detail = onlineSync.invoice(id)
      if (!detail) throw new Error('Website invoice not found locally yet.')
      return {name:detail.record.invoice_number || id,html:websiteInvoiceHtml(detail.record,detail.customer)}
    }
    throw new Error('Unknown printable document.')
  }
  ipcMain.handle('desk:paper-html',(event,id,kind)=>allowed(event) && paper(id,kind).html)

  ipcMain.handle('desk:share-quotation',(event,id,action)=>{
    if (!allowed(event)) return false
    const quotation = store.quotation(id)
    if (!quotation.structured) throw new Error('Add item details before sharing this quotation.')
    const total = new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR'}).format(quotation.amount/100)
    const subject = 'Quotation '+quotation.reference+' from Gnapika Computer Shopee'
    const message = `Hello ${quotation.name},\n\nHere are the details of your quotation from Gnapika Computer Shopee.\nQuotation: ${quotation.reference}\nProject: ${quotation.quotation_name}\nAmount: ${total}`
    if (action==='message') return message
    if (action==='copy') {
      clipboard.writeText(message)
      return true
    }
    if (action==='whatsapp') {
      const digits = quotation.phone.replace(/\D/g,'').replace(/^0(?=\d{10}$)/,'')
      const recipient = digits.length===10 ? '91'+digits : (/^[1-9]\d{7,14}$/.test(digits) ? digits : '')
      return shell.openExternal('https://wa.me/'+recipient+'?text='+encodeURIComponent(message))
    }
    if (action==='email') {
      const recipient = encodeURIComponent(quotation.company_email || '')
      return shell.openExternal(`mailto:${recipient}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(message)}`)
    }
    throw new Error('Unknown quotation share action.')
  })

  async function withPrintWindow(html,action) {
    const printWindow = new BrowserWindow({ show:false, parent:window, webPreferences:{ sandbox:true, contextIsolation:true } })
    printWindows.add(printWindow)
    try {
      await printWindow.loadURL('data:text/html;charset=utf-8;base64,' + Buffer.from(html).toString('base64'))
      if (!unlocked || printWindow.isDestroyed()) return false
      return await action(printWindow.webContents)
    } finally {
      printWindows.delete(printWindow)
      if (!printWindow.isDestroyed()) printWindow.destroy()
    }
  }

  ipcMain.handle('desk:print', (event,id,kind) => {
    if (!allowed(event)) return false
    return withPrintWindow(paper(id,kind).html,view => new Promise(resolve =>
      view.print({ silent:false,printBackground:true },success=>resolve(success))))
  })

  ipcMain.handle('desk:pdf', async (event,id,kind) => {
    if (!allowed(event)) return false
    const document = paper(id,kind)
    const result = await dialog.showSaveDialog(window, {
      title:'Save PDF',defaultPath:document.name.replaceAll('/','-')+'.pdf',
      filters:[{ name:'PDF document',extensions:['pdf'] }],
    })
    if (result.canceled || !result.filePath || !allowed(event)) return false
    const pdf = await withPrintWindow(document.html,view => view.printToPDF({ pageSize:'A4',printBackground:true,preferCSSPageSize:true }))
    if (!pdf || !allowed(event)) return false
    writeFileSync(result.filePath,pdf)
    return true
  })

  ipcMain.handle('desk:backup', async (event) => {
    if (!allowed(event)) return false
    const result = await dialog.showSaveDialog(window, {
      title: 'Save a database backup',
      defaultPath: 'Gnapika-backup-' + new Date().toISOString().slice(0, 19).replaceAll(':','-') + '.sqlite',
      filters: [{ name: 'SQLite backup', extensions: ['sqlite'] }],
    })
    if (result.canceled || !result.filePath || !allowed(event)) return false
    return store.backup(result.filePath)
  })

  void window.loadFile(lockedPage)
})
app.on('window-all-closed', () => app.quit())
app.on('will-quit', () => { onlineSync?.close(); fileQueue?.close(); cloudBackup?.close(); store?.close() })
