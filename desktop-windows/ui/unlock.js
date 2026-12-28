'use strict'

const form=document.getElementById('unlock-form')
const submit=document.getElementById('unlock-button')
const password=form.elements.password
const confirmation=form.elements.confirmation
const errorMessage=document.getElementById('lock-error')
function fail(message) {
  errorMessage.textContent=message
  errorMessage.hidden=false
}
async function initialize() {
  try {
    const status=await window.desk.passwordStatus()
    if (!status || status.broken) {
      fail('The local password settings cannot be read. The desk is locked.')
      return
    }
    if (status.setup) {
      document.getElementById('lock-title').textContent='Set your app password'
      document.getElementById('lock-description').textContent='Choose at least 8 characters. You will use this password each time you open the offline desk.'
      document.getElementById('confirmation-field').hidden=false
      password.autocomplete='new-password'
      password.minLength=8
      confirmation.required=true
      confirmation.minLength=8
      submit.textContent='Set password and open'
      password.addEventListener('keydown',event=>{
        if (event.key==='Enter' && password.checkValidity() && !confirmation.value) {
          event.preventDefault()
          confirmation.focus()
        }
      })
    }
    form.hidden=false
    password.focus()
  } catch {
    fail('The lock screen could not be initialized.')
  }
}
form.addEventListener('submit',async event=>{
  event.preventDefault()
  if (submit.disabled) return
  submit.disabled=true
  errorMessage.hidden=true
  try {
    await window.desk.unlock({password:password.value,confirmation:confirmation.value})
  } catch (error) {
    fail(String(error.message).replace(/^Error invoking remote method '[^']+': Error:\s*/, ''))
    submit.disabled=false
    password.focus()
    password.select()
  }
})
void initialize()
