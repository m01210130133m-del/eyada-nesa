import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { supabase, supabaseReady } from './supabase'

const SECTIONS = [
  ['dashboard', 'الرئيسية'], ['patients', 'ملفات المرضى'],
  ['appointments', 'الحجوزات'], ['todayVisits', 'زيارات اليوم'], ['visits', 'الزيارات القادمة'], ['procedures', 'الإجراءات'],
  ['finance', 'الحسابات'], ['reports', 'التقارير'], ['account', 'حسابي']
]
const today = () => { const d = new Date(); const local = new Date(d.getTime() - d.getTimezoneOffset() * 60000); return local.toISOString().slice(0, 10) }
const money = n => new Intl.NumberFormat('ar-EG', { maximumFractionDigits: 2 }).format(Number(n || 0))
const dateLabel = d => d ? new Date(d + 'T00:00:00').toLocaleDateString('ar-EG') : '—'
const emptyPatient = { full_name: '', phone: '', section: 'pregnancy', notes: '', next_visit_date: '' }

export default function App() {
  const [session, setSession] = useState(null)
  const [member, setMember] = useState(null)
  const [section, setSection] = useState('dashboard')
  const [menuOpen, setMenuOpen] = useState(false)
  const [patients, setPatients] = useState([])
  const [members, setMembers] = useState([])
  const [visits, setVisits] = useState([])
  const [appointments, setAppointments] = useState([])
  const [procedures, setProcedures] = useState([])
  const [finance, setFinance] = useState([])
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState(null)
  const [detail, setDetail] = useState({ visits: [], procedures: [], finance: [], attachments: [] })
  const [files, setFiles] = useState([])
  const [login, setLogin] = useState({ email: '', password: '' })
  const [form, setForm] = useState(null)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')

  const isOwner = member?.role === 'owner'
  const user = session?.user

  const loadData = useCallback(async () => {
    if (!user || !supabase) return
    setBusy(true); setError('')
    try {
      const [{ data: m, error: me }, { data: p, error: pe }, { data: v, error: ve }, { data: pr, error: pre }, { data: ap, error: ape }] = await Promise.all([
        supabase.from('clinic_members').select('*').eq('user_id', user.id).maybeSingle(),
        supabase.from('patients').select('*').order('created_at', { ascending: false }).limit(500),
        supabase.from('visits').select('*, patients(file_number, full_name)').gte('visit_date', today()).order('visit_date').limit(300),
        supabase.from('procedures').select('*, patients(file_number, full_name)').order('procedure_date', { ascending: false }).limit(300),
        supabase.from('appointments').select('*, patients(file_number, full_name, phone)').gte('appointment_date', today()).order('appointment_date').order('appointment_time').limit(500)
      ])
      if (me) throw me
      if (pe) throw pe
      if (ve) throw ve
      if (pre) throw pre
      if (ape) throw ape
      if (!m?.is_active) { setMember(null); setError('الحساب غير مربوط بدور نشط في العيادة. تواصل مع المالك.'); return }
      setMember(m); setPatients(p || []); setVisits(v || []); setProcedures(pr || []); setAppointments(ap || [])
      if (m.role === 'owner') {
        const [{ data: f, error: fe }, { data: allMembers, error: mErr }] = await Promise.all([
          supabase.from('financial_entries').select('*, patients(file_number, full_name)').order('entry_date', { ascending: false }).limit(1000),
          supabase.from('clinic_members').select('user_id, full_name, role, doctor_name, is_active').order('full_name')
        ])
        if (fe) throw fe
        if (mErr) throw mErr
        setFinance(f || []); setMembers(allMembers || [])
      } else { setFinance([]); setMembers([m]) }
    } catch (e) { setError(e.message || 'تعذر تحميل البيانات') }
    finally { setBusy(false) }
  }, [user])

  useEffect(() => {
    if (!supabase) return
    supabase.auth.getSession().then(({ data }) => setSession(data.session))
    const { data } = supabase.auth.onAuthStateChange((_event, next) => setSession(next))
    return () => data.subscription.unsubscribe()
  }, [])
  useEffect(() => { if (user) loadData(); else { setMember(null); setPatients([]) } }, [user, loadData])

  const openPatient = async patient => {
    setSelected(patient); setError('')
    const [v, p, a, f] = await Promise.all([
      supabase.from('visits').select('*').eq('patient_id', patient.id).order('visit_date', { ascending: false }),
      supabase.from('procedures').select('*').eq('patient_id', patient.id).order('procedure_date', { ascending: false }),
      supabase.from('patient_attachments').select('*').eq('patient_id', patient.id).order('created_at', { ascending: false }),
      isOwner ? supabase.from('financial_entries').select('*').eq('patient_id', patient.id).order('entry_date', { ascending: false }) : Promise.resolve({ data: [] })
    ])
    const err = v.error || p.error || a.error || f.error
    if (err) setError(err.message)
    setDetail({ visits: v.data || [], procedures: p.data || [], attachments: a.data || [], finance: f.data || [] })
  }

  const filteredPatients = useMemo(() => {
    const q = query.trim().toLocaleLowerCase()
    return patients.filter(p => !q || [p.full_name, p.phone, String(p.file_number)].some(x => String(x || '').toLocaleLowerCase().includes(q)))
  }, [patients, query])

  async function signIn(e) {
    e.preventDefault(); setBusy(true); setError('')
    const { error: e1 } = await supabase.auth.signInWithPassword(login)
    if (e1) setError('تعذر تسجيل الدخول. راجع البريد وكلمة المرور أو حالة الحساب.')
    setBusy(false)
  }
  async function signOut() { await supabase.auth.signOut(); setSelected(null); setMember(null) }

  async function savePatient(e) {
    e.preventDefault(); setBusy(true); setError('')
    const payload = { full_name: form.full_name.trim(), phone: form.phone.trim() || null, section: form.section, notes: form.notes.trim() || null, next_visit_date: form.next_visit_date || null }
    if (!payload.full_name) { setError('اكتب اسم المريضة'); setBusy(false); return }
    if (form.id) {
      const { error: e1 } = await supabase.from('patients').update(payload).eq('id', form.id)
      if (e1) setError(e1.message)
    } else {
      payload.assigned_doctor_id = isOwner ? (form.assigned_doctor_id || user.id) : user.id
      const { error: e1 } = await supabase.from('patients').insert(payload)
      if (e1) setError(e1.message)
    }
    setBusy(false)
    if (!error) { setForm(null); await loadData(); setNotice('تم حفظ ملف المريضة') }
  }

  async function saveAppointment(e) {
    e.preventDefault()
    if (!isOwner) return
    setBusy(true); setError('')
    const f = form
    let patientId = f.patient_id || null
    let createdPatientId = null
    try {
      if (!patientId) {
        if (!f.full_name?.trim()) throw new Error('اكتب اسم المريضة')
        if (!f.assigned_doctor_id) throw new Error('اختر الطبيب المسؤول')
        const { data: created, error: patientError } = await supabase.from('patients').insert({          full_name: f.full_name.trim(), phone: f.phone?.trim() || null, section: f.patient_section || 'women',
          assigned_doctor_id: f.assigned_doctor_id, notes: null, next_visit_date: f.appointment_date || null
        }).select('id').single()
        if (patientError) throw patientError
        patientId = created.id; createdPatientId = created.id
      }
      const { error: appointmentError } = await supabase.from('appointments').insert({
        patient_id: patientId, doctor_id: f.assigned_doctor_id, appointment_date: f.appointment_date,
        appointment_time: f.appointment_time || null, operational_note: f.operational_note?.trim() || null,
        created_by: user.id
      })
      if (appointmentError) {
        if (createdPatientId) await supabase.from('patients').delete().eq('id', createdPatientId)
        throw appointmentError
      }
      setForm(null); setNotice('تم حفظ الحجز'); await loadData()
    } catch (e) { setError(e.message || 'تعذر حفظ الحجز') }
    finally { setBusy(false) }
  }

  async function updateAppointment(id, patch) {
    if (!isOwner) return
    setBusy(true); setError('')
    const { error: e1 } = await supabase.from('appointments').update(patch).eq('id', id)
    if (e1) { setError(e1.message); setBusy(false); return false }
    setNotice('تم تحديث حالة الحجز')
    await loadData()
    setBusy(false)
    return true
  }

  async function saveChild(e, kind) {
    e.preventDefault(); setBusy(true); setError('')
    const f = form
    let table, payload
    if (kind === 'visit') {
      table = 'visits'; payload = { patient_id: selected.id, visit_date: f.visit_date || today(), visit_type: f.visit_type, doctor_id: isOwner ? (f.doctor_id || user.id) : user.id, notes: f.notes || null, next_visit_date: f.next_visit_date || null }
    } else if (kind === 'procedure') {
      table = 'procedures'; payload = { patient_id: selected.id, procedure_name: f.procedure_name, procedure_date: f.procedure_date || today(), details: f.details || null, doctor_id: isOwner ? (f.doctor_id || user.id) : user.id }
    } else {
      table = 'financial_entries'; payload = { patient_id: selected.id, entry_type: f.entry_type, description: f.description || null, amount: Number(f.amount), entry_date: f.entry_date || today(), created_by: user.id }
    }
    const { error: e1 } = await supabase.from(table).insert(payload)
    if (e1) setError(e1.message)
    setBusy(false)
    if (!e1) { setForm(null); await openPatient(selected); await loadData(); setNotice('تم الحفظ') }
  }

  async function uploadFiles(e) {
    const chosen = Array.from(e.target.files || [])
    if (!chosen.length) return
    setBusy(true); setError('')
    for (const file of chosen) {
      if (file.size > 15 * 1024 * 1024) { setError('الحد الأقصى لحجم الملف 15 ميجابايت'); continue }
      const path = selected.id + '/' + crypto.randomUUID() + '-' + file.name.replace(/[^\p{L}\p{N}._-]/gu, '_')
      const { error: upError } = await supabase.storage.from('clinic-patient-files').upload(path, file, { contentType: file.type, upsert: false })
      if (upError) { setError(upError.message); continue }
      const { error: rowError } = await supabase.from('patient_attachments').insert({ patient_id: selected.id, storage_path: path, file_name: file.name, mime_type: file.type, file_size: file.size, category: file.type.startsWith('image/') ? 'imaging' : 'document', uploaded_by: user.id })
      if (rowError) { setError(rowError.message); await supabase.storage.from('clinic-patient-files').remove([path]) }
    }
    e.target.value = ''
    await openPatient(selected); setBusy(false)
  }

  async function openAttachment(item) {
    const { data, error: e1 } = await supabase.storage.from('clinic-patient-files').createSignedUrl(item.storage_path, 60)
    if (e1) setError(e1.message)
    else window.open(data.signedUrl, '_blank', 'noopener,noreferrer')
  }

  async function deletePatient(patient) {
    if (!isOwner || !window.confirm('تأكيد حذف ملف المريضة؟ لا يمكن التراجع عن هذا الإجراء.')) return
    setBusy(true)
    const { error: e1 } = await supabase.from('patients').delete().eq('id', patient.id)
    if (e1) setError(e1.message)
    else { setSelected(null); setNotice('تم حذف الملف'); await loadData() }
    setBusy(false)
  }

  const total = finance.filter(x => x.entry_type !== 'payment').reduce((s, x) => s + Number(x.amount), 0)
  const paid = finance.filter(x => x.entry_type === 'payment').reduce((s, x) => s + Number(x.amount), 0)
  const visitsToday = appointments.filter(a => a.appointment_date === today()).length

  if (!supabaseReady) return <main className="login-wrap"><section className="login-card"><div className="brand-mark">ع</div><h1>عيادة النساء والولادة</h1><p>إعداد الاتصال غير مكتمل. أضف VITE_SUPABASE_URL و VITE_SUPABASE_PUBLISHABLE_KEY في إعدادات بيئة النشر.</p></section></main>
  if (!session) return <main className="login-wrap"><section className="login-card"><div className="brand-mark">ع</div><p className="eyebrow">نظام الإدارة الطبي</p><h1>عيادة النساء والولادة</h1><p className="muted">سجّل الدخول بحساب معتمد من إدارة العيادة.</p><form onSubmit={signIn}><label>البريد الإلكتروني<input type="email" value={login.email} onChange={e => setLogin({ ...login, email: e.target.value })} required /></label><label>كلمة المرور<input type="password" value={login.password} onChange={e => setLogin({ ...login, password: e.target.value })} required /></label><button className="primary" disabled={busy}>{busy ? 'جارٍ الدخول…' : 'تسجيل الدخول'}</button></form>{error && <p className="warning">{error}</p>}</section></main>
  if (!member) return <main className="login-wrap"><section className="login-card"><h1>الحساب غير مربوط بالعيادة</h1><p>تم تسجيل الدخول، لكن الحساب غير موجود ضمن أعضاء العيادة النشطين. يلزم أن يربطه المالك بالدور الصحيح.</p>{error && <p className="warning">{error}</p>}<button className="primary" onClick={signOut}>تسجيل الخروج</button></section></main>

  return <div className="app-shell">
    {menuOpen && <button className="sidebar-backdrop" aria-label="إغلاق القائمة" onClick={() => setMenuOpen(false)} />}
    <aside className={menuOpen ? "sidebar sidebar-open" : "sidebar"}><div className="brand"><span className="brand-mark small">ع</span><div><b>عيادة النساء</b><small>{isOwner ? 'حساب المالك' : member.doctor_name || member.full_name}</small></div><button className="sidebar-close" aria-label="إغلاق القائمة" onClick={() => setMenuOpen(false)}>×</button></div>
      <nav>{SECTIONS.filter(([id]) => id !== 'finance' || isOwner).map(([id, label]) => <button key={id} className={section === id ? 'nav-item active' : 'nav-item'} onClick={() => { setSection(id); setSelected(null); setMenuOpen(false) }}>{label}</button>)}</nav>
      <button className="logout" onClick={() => { setMenuOpen(false); signOut() }}>تسجيل الخروج</button>
    </aside>
    <main className="content">
      <div className="mobile-topbar"><div className="mobile-brand"><span className="mobile-brand-mark">ع</span><div><strong>عيادة النساء والولادة</strong><small>نظام إدارة العيادة</small></div></div><button className="menu-toggle" onClick={() => setMenuOpen(true)} aria-label="فتح القائمة الجانبية"><span>☰</span><b>القائمة</b></button></div>
      <header><div><p className="eyebrow">نظام إدارة العيادة</p><h1>{selected ? selected.full_name : SECTIONS.find(x => x[0] === section)?.[1]}</h1></div><div className="header-actions"><span className="secure">{isOwner ? 'المالك' : 'طبيب'}</span><button className="secondary" onClick={loadData}>تحديث</button><VoiceChatAssistant /><VoiceAssistant isOwner={isOwner} appointments={appointments} members={members} onNavigate={setSection} onRefresh={loadData} onUpdate={updateAppointment} onCreateAppointment={({ appointment_date, assigned_doctor_id }) => { setSection('appointments'); setForm({ kind:'appointment', appointment_date, appointment_time:'', assigned_doctor_id, patient_section:'women' }) }} /></div></header>
      {error && <p className="alert">{error}</p>}{notice && <p className="success" onClick={() => setNotice('')}>{notice} ×</p>}{busy && <p className="muted">جارٍ تنفيذ الطلب…</p>}
      {selected ? <PatientDetails patient={selected} detail={detail} isOwner={isOwner} onBack={() => setSelected(null)} onAdd={kind => setForm({ kind, visit_date: today(), procedure_date: today(), entry_date: today(), visit_type: 'follow_up', entry_type: 'consultation', amount: '' })} onUpload={uploadFiles} onOpenFile={openAttachment} onDelete={() => deletePatient(selected)} />
      : section === 'dashboard' ? <><div className="stats"><Stat label="إجمالي ملفات المرضى" value={patients.length} /><Stat label="مواعيد اليوم" value={visitsToday} /><Stat label="الإجراءات المسجلة" value={procedures.length} />{isOwner && <Stat label="إجمالي المقبوضات" value={money(paid) + ' ج.م'} />}</div><section className="panel"><div className="section-head"><h2>مواعيد قادمة</h2><button className="secondary" onClick={() => setSection('visits')}>عرض الكل</button></div><VisitList visits={visits.slice(0, 8)} onOpen={v => { const p = patients.find(x => x.id === v.patient_id); if (p) openPatient(p) }} /></section><p className="footnote">احرص على تسجيل الخروج من الأجهزة المشتركة. لا تستخدم بيانات حقيقية قبل إتمام اختبارات الخصوصية والمراجعة المهنية.</p></>
      : section === 'patients' ? <section className="panel"><div className="section-head"><h2>ملفات المرضى</h2><button className="primary compact" onClick={() => setForm({ ...emptyPatient, assigned_doctor_id: user.id })}>+ ملف جديد</button></div><input className="search" placeholder="ابحثي بالاسم أو رقم الملف أو الهاتف" value={query} onChange={e => setQuery(e.target.value)} /><PatientList patients={filteredPatients} members={members} isOwner={isOwner} onOpen={openPatient} onEdit={p => setForm({ ...p })} /></section>
      : section === 'appointments' ? <section className="panel"><div className="section-head"><h2>الحجوزات</h2>{isOwner && <button className="primary compact" onClick={() => setForm({ kind: 'appointment', appointment_date: today(), appointment_time: '', assigned_doctor_id: members.find(m => m.role === 'doctor' && m.is_active)?.user_id || user.id, patient_section: 'women' })}>+ حجز جديد</button>}</div><AppointmentList appointments={appointments} members={members} isOwner={isOwner} onOpen={a => { const p = patients.find(x => x.id === a.patient_id); if (p) openPatient(p) }} onUpdate={updateAppointment} /></section>
      : section === 'todayVisits' ? <section className="panel"><h2>زيارات اليوم · {dateLabel(today())}</h2><AppointmentList appointments={appointments.filter(a => a.appointment_date === today())} members={members} isOwner={isOwner} onOpen={a => { const p = patients.find(x => x.id === a.patient_id); if (p) openPatient(p) }} onUpdate={updateAppointment} /></section>
      : section === 'visits' ? <section className="panel"><h2>الزيارات الطبية المسجلة</h2><VisitList visits={visits} onOpen={v => { const p = patients.find(x => x.id === v.patient_id); if (p) openPatient(p) }} /></section>
      : section === 'procedures' ? <section className="panel"><h2>سجل الإجراءات</h2><div className="table-wrap"><table><thead><tr><th>المريضة</th><th>الإجراء</th><th>التاريخ</th><th>الطبيب</th></tr></thead><tbody>{procedures.map(x => <tr key={x.id}><td>{x.patients?.full_name || '—'}</td><td>{x.procedure_name}</td><td>{dateLabel(x.procedure_date)}</td><td>{members.find(m => m.user_id === x.doctor_id)?.full_name || '—'}</td></tr>)}</tbody></table></div></section>
      : section === 'finance' && isOwner ? <section className="panel"><h2>الحسابات</h2><div className="stats"><Stat label="إجمالي قيمة الكشوفات والإجراءات" value={money(total) + ' ج.م'} /><Stat label="إجمالي المدفوعات" value={money(paid) + ' ج.م'} /></div><div className="table-wrap"><table><thead><tr><th>المريضة</th><th>النوع</th><th>التفاصيل</th><th>القيمة</th><th>التاريخ</th></tr></thead><tbody>{finance.map(x => <tr key={x.id}><td>{x.patients?.full_name || '—'}</td><td>{x.entry_type === 'payment' ? 'دفعة' : x.entry_type === 'procedure' ? 'إجراء' : 'كشف'}</td><td>{x.description || '—'}</td><td>{money(x.amount)} ج.م</td><td>{dateLabel(x.entry_date)}</td></tr>)}</tbody></table></div></section>
      : section === 'account' ? <section className="panel"><h2>بيانات حسابي</h2><div className="stats"><Stat label="الاسم" value={member.full_name || '—'} /><Stat label="البريد الإلكتروني" value={user.email || '—'} /><Stat label="نوع الحساب" value={isOwner ? 'المالك' : 'طبيب'} /><Stat label="اسم الطبيب" value={member.doctor_name || '—'} /><Stat label="حالة الحساب" value={member.is_active ? 'نشط' : 'غير نشط'} /></div><p className="muted">هذه البيانات تخص الحساب المسجّل حاليًا فقط.</p><div className="action-row"><button className="secondary" onClick={loadData}>تحديث البيانات</button><button className="danger" onClick={signOut}>تسجيل الخروج</button></div></section>
      : <section className="panel"><h2>التقارير</h2><div className="stats"><Stat label="ملفات المرضى" value={patients.length} /><Stat label="الزيارات المسجلة" value={visits.length} /><Stat label="الإجراءات" value={procedures.length} />{isOwner && <Stat label="المدفوعات المسجلة" value={money(paid) + ' ج.م'} />}</div><p className="muted">الأرقام المعروضة تخص السجلات التي يستطيع هذا الحساب الوصول إليها. يمكن طباعة الصفحة من قائمة المتصفح.</p><button className="secondary" onClick={() => window.print()}>طباعة التقرير</button></section>}
    </main>
    {form && (form.kind === 'appointment' ? <AppointmentModal form={form} setForm={setForm} patients={patients} members={members} onClose={() => setForm(null)} onSubmit={saveAppointment} busy={busy} /> : <Modal form={form} setForm={setForm} members={members} isOwner={isOwner} onClose={() => setForm(null)} onSubmit={e => form.kind ? saveChild(e, form.kind) : savePatient(e)} busy={busy} />)}
  </div>
}


function AppointmentModal({ form, setForm, patients, members, onClose, onSubmit, busy }) {
  const change = (k,v) => setForm(old => ({...old,[k]:v}))
  const doctorPatients = patients.filter(p => p.assigned_doctor_id === form.assigned_doctor_id)
  return <div className="modal-backdrop"><form className="modal-card" onSubmit={onSubmit}>
    <div className="section-head"><h2>حجز موعد جديد</h2><button type="button" className="text-button" onClick={onClose}>إغلاق ×</button></div>
    <label>الطبيب المسؤول<select required value={form.assigned_doctor_id || ''} onChange={e => setForm(old => ({...old, assigned_doctor_id:e.target.value, patient_id:''}))}><option value="">اختر الطبيب</option>{members.filter(m => m.role === 'doctor' && m.is_active).map(m => <option key={m.user_id} value={m.user_id}>{m.doctor_name || m.full_name}</option>)}</select></label>
    <label>ملف المريضة<select value={form.patient_id || ''} onChange={e => change('patient_id',e.target.value)}><option value="">مريضة جديدة / إنشاء ملف عند الطبيب المختار</option>{doctorPatients.map(p => <option key={p.id} value={p.id}>#{p.file_number} · {p.full_name} {p.phone ? '· '+p.phone : ''}</option>)}</select></label>
    {!form.patient_id && <><label>اسم المريضة<input required value={form.full_name || ''} onChange={e => change('full_name',e.target.value)} /></label><label>رقم الهاتف<input type="tel" value={form.phone || ''} onChange={e => change('phone',e.target.value)} /></label><label>القسم<select value={form.patient_section || 'women'} onChange={e => change('patient_section',e.target.value)}><option value="women">نساء</option><option value="pregnancy">متابعة حمل</option></select></label></>}
    <label>تاريخ الحجز<input type="date" required min={today()} value={form.appointment_date || ''} onChange={e => change('appointment_date',e.target.value)} /></label>
    <label>الساعة<input type="time" value={form.appointment_time || ''} onChange={e => change('appointment_time',e.target.value)} /></label>
    <label>ملاحظة إدارية (اختياري)<textarea rows="2" value={form.operational_note || ''} onChange={e => change('operational_note',e.target.value)} /></label>
    <p className="muted">إذا اخترت طبيبًا آخر، سيُنشأ ملف مستقل للمريضة عند هذا الطبيب عند عدم وجود ملف مرتبط به. لن تُنسخ أي ملاحظات طبية من ملف آخر.</p>
    <button className="primary" disabled={busy || !form.assigned_doctor_id}>{busy ? 'جارٍ الحفظ…' : 'حفظ الحجز'}</button>
  </form></div>
}
function AppointmentList({ appointments, members, isOwner, onOpen, onUpdate }) {
  if (!appointments.length) return <p className="muted empty">لا توجد حجوزات في هذه القائمة.</p>;
  const statusLabel = a => a.status === 'completed' ? 'انتهت' : a.status === 'cancelled' ? 'ملغي' : a.entered_doctor ? 'دخلت للطبيب' : a.is_paid ? 'تم الدفع' : a.is_arrived ? 'وصلت' : 'محجوز';
  return <div className="table-wrap"><table><thead><tr><th>المريضة</th><th>رقم الملف</th><th>الطبيب</th><th>التاريخ</th><th>الساعة</th><th>الحالة</th><th>إجراءات الاستقبال</th></tr></thead><tbody>{appointments.map(a => <tr key={a.id}>
    <td>{a.patients?.full_name || '—'}</td><td>{a.patients?.file_number || '—'}</td><td>{members.find(m => m.user_id === a.doctor_id)?.doctor_name || members.find(m => m.user_id === a.doctor_id)?.full_name || '—'}</td><td>{dateLabel(a.appointment_date)}</td><td>{a.appointment_time ? String(a.appointment_time).slice(0,5) : '—'}</td><td>{statusLabel(a)}{a.is_paid ? <small className="muted"> · {money(a.payment_amount)} ج.م</small> : null}</td>
    <td><div className="action-row"><button className="text-button" onClick={() => onOpen(a)}>فتح الملف</button>{isOwner && !a.is_arrived && <button className="secondary small-btn" onClick={() => onUpdate(a.id,{is_arrived:true,status:'arrived'})}>تسجيل الوصول ✓</button>}{isOwner && a.is_arrived && !a.is_paid && <button className="secondary small-btn" onClick={() => { const amount = window.prompt('اكتب المبلغ المدفوع بالجنيه'); if (amount === null) return; const value = Number(amount); if (!Number.isFinite(value) || value < 0) { window.alert('اكتب مبلغًا صحيحًا'); return } onUpdate(a.id,{is_paid:true,payment_amount:value,status:'paid'}) }}>تسجيل الدفع ✓</button>}{isOwner && a.is_paid && !a.entered_doctor && <button className="primary small-btn" onClick={() => onUpdate(a.id,{entered_doctor:true,status:'with_doctor'})}>دخول للطبيب</button>}{isOwner && a.entered_doctor && a.status !== 'completed' && <button className="secondary small-btn" onClick={() => onUpdate(a.id,{status:'completed'})}>إنهاء الزيارة</button>}</div></td>
  </tr>)}</tbody></table></div>
}


function normalizeVoiceText(value) {
  return String(value || '').toLocaleLowerCase('ar-EG')
    .replace(/[\u064B-\u065F\u0670]/g, '')
    .replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي')
    .replace(/[٠-٩]/g, d => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/[،,.!?؟؛:]/g, ' ').replace(/\s+/g, ' ').trim()
}
function parseVoiceAppointmentDate(value) {
  const text = normalizeVoiceText(value)
  const base = new Date()
  const toLocalISO = d => new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,10)
  const addDays = n => { const d = new Date(base); d.setDate(d.getDate()+n); return toLocalISO(d) }
  if (['النهارده','اليوم'].includes(text)) return today()
  if (['بكره','غدا'].includes(text)) return addDays(1)
  if (text === 'بعد بكره') return addDays(2)
  const match = text.match(/^(\d{1,2})[\/-](\d{1,2})(?:[\/-](\d{4}))?$/)
  if (!match) return null
  const day = Number(match[1]), month = Number(match[2]), year = Number(match[3] || base.getFullYear())
  const d = new Date(year, month-1, day)
  if (d.getFullYear() !== year || d.getMonth() !== month-1 || d.getDate() !== day) return null
  return new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,10)
}
function VoiceAssistant({ isOwner, appointments, members, onNavigate, onRefresh, onUpdate, onCreateAppointment }) {
  const [listening, setListening] = useState(false)
  const [heard, setHeard] = useState('')
  const [message, setMessage] = useState('')
  const [pending, setPending] = useState(null)
  const [audioConsent, setAudioConsent] = useState(false)
  const recognitionRef = useRef(null)
  const say = text => { if ('speechSynthesis' in window && typeof SpeechSynthesisUtterance !== 'undefined') { window.speechSynthesis.cancel(); const utterance = new SpeechSynthesisUtterance(text); utterance.lang = 'ar-EG'; window.speechSynthesis.speak(utterance) } }
  useEffect(() => () => { try { recognitionRef.current?.abort() } catch {} }, [])
  const interpret = async (raw, confidence) => {
    const text = normalizeVoiceText(raw); setHeard(raw)
    if (!text) { setMessage('لم أسمع أمرًا واضحًا. جرّب مرة أخرى.'); return }
    if (typeof confidence === 'number' && confidence > 0 && confidence < 0.78) { setMessage('درجة وضوح الصوت منخفضة؛ لن أنفذ شيئًا. أعد الأمر بوضوح.'); return }
    if (/(ايه عندنا النهارده|ايه عندي النهارده|مواعيد النهارده|حجوزات النهارده|اعرض حجوزات اليوم|اعرض مواعيد اليوم)/.test(text)) {
      if (!supabase) { const reply = 'الاتصال بقاعدة بيانات العيادة غير متاح الآن.'; setMessage(reply); say(reply); return }
      setMessage('براجع جدول حجوزات النهارده…')
      try {
        // Read only the public-facing appointment summary fields needed for the spoken schedule.
        // Supabase Row Level Security still applies to the signed-in clinic member.
        const { data: todays, error } = await supabase
          .from('appointments')
          .select('appointment_date, appointment_time, doctor_id, patients(full_name)')
          .eq('appointment_date', today())
          .order('appointment_time')
          .limit(200)
        if (error) throw error
        if (!todays?.length) { const reply = 'لا توجد حجوزات مسجلة لك اليوم.'; setMessage(reply); say(reply); return }
        const lines = todays.map((a,i) => {
          const patient = a.patients?.full_name || 'اسم غير متاح'
          const time = a.appointment_time ? String(a.appointment_time).slice(0,5) : 'من غير وقت محدد'
          const doctor = members.find(m => m.user_id === a.doctor_id)
          const doctorName = doctor?.doctor_name || doctor?.full_name
          return (i+1)+'. '+patient+'، الساعة '+time+(doctorName ? '، عند '+doctorName : '')
        })
        const reply = 'عندنا '+todays.length+' حجز النهارده: '+lines.join('؛ ')
        setMessage(reply)
        say(reply)
      } catch (error) {
        const reply = 'تعذر تحميل جدول اليوم. تأكد من اتصال الإنترنت وصلاحية حسابك، ثم حاول مرة أخرى.'
        setMessage(reply)
        say(reply)
      }
      return
    }
    const createMatch = text.match(/^ضيف حجز(?: جديد)?(?: يوم)? (النهارده|اليوم|بكره|غدا|بعد بكره|\d{1,2}[\/-]\d{1,2}(?:[\/-]\d{4})?) عند (?:الدكتور|دكتور) (.+)$/)
    if (createMatch) {
      if (!isOwner) { setMessage('إضافة الحجوزات الصوتية متاحة لحساب المالك فقط.'); return }
      const appointmentDate = parseVoiceAppointmentDate(createMatch[1])
      if (!appointmentDate || appointmentDate < today()) { setMessage('التاريخ غير واضح أو في الماضي. قل اليوم أو بكره أو تاريخًا مثل 20/12/2026.'); return }
      const doctorText = normalizeVoiceText(createMatch[2])
      const doctor = members.find(m => m.role === 'doctor' && m.is_active && normalizeVoiceText(m.doctor_name || m.full_name) === doctorText)
      if (!doctor) { setMessage('لم أجد طبيبًا نشطًا بهذا الاسم. قل اسم الطبيب كما يظهر في قائمة الأطباء.'); return }
      const label = 'فتح نموذج حجز يوم '+dateLabel(appointmentDate)+' عند '+(doctor.doctor_name || doctor.full_name)
      setPending({ kind:'createAppointment', appointment_date:appointmentDate, assigned_doctor_id:doctor.user_id, label })
      setMessage('سأفتح نموذج الحجز. اكتب اسم المريضة بنفسك داخل البرنامج، ثم راجع البيانات واحفظ الحجز.'); return
    }
    const pages = [
      { phrases:['افتح الرئيسية','افتح الصفحه الرئيسيه','اذهب للرئيسيه'], section:'dashboard', label:'فتح الرئيسية' },
      { phrases:['افتح الحجوزات','اذهب للحجوزات','اعرض الحجوزات'], section:'appointments', label:'فتح الحجوزات' },
      { phrases:['افتح زيارات اليوم','اعرض زيارات اليوم','اذهب لزيارات اليوم'], section:'todayVisits', label:'فتح زيارات اليوم' },
      { phrases:['افتح ملفات المرضى','اعرض ملفات المرضى','اذهب لملفات المرضى'], section:'patients', label:'فتح ملفات المرضى' },
      { phrases:['افتح الزيارات القادمه','افتح الزيارات الطبيه','اذهب للزيارات القادمه'], section:'visits', label:'فتح الزيارات القادمة' },
      { phrases:['افتح الاجراءات','اذهب للاجراءات'], section:'procedures', label:'فتح الإجراءات' },
      { phrases:['افتح التقارير','اذهب للتقارير'], section:'reports', label:'فتح التقارير' },
      { phrases:['افتح حسابي','اذهب لحسابي'], section:'account', label:'فتح حسابي' },
      { phrases:['افتح الحسابات','اذهب للحسابات'], section:'finance', label:'فتح الحسابات', owner:true }
    ]
    const page = pages.find(p => p.phrases.some(x => normalizeVoiceText(x) === text))
    if (page) { if (page.owner && !isOwner) { setMessage('هذا الأمر متاح للمالك فقط.'); return }; setPending({ kind:'navigate', section:page.section, label:page.label }); setMessage('راجع الأمر قبل تأكيده.'); return }
    if (['حدث البيانات','تحديث البيانات','اعمل تحديث'].includes(text)) { setPending({ kind:'refresh', label:'تحديث بيانات الشاشة' }); setMessage('راجع الأمر قبل تأكيده.'); return }
    const patterns = [{ regex:/^سجل وصول ملف رقم (\d+)$/, action:'arrived' },{ regex:/^سجل دخول الطبيب ملف رقم (\d+)$/, action:'entered' },{ regex:/^سجل دفع ملف رقم (\d+) مبلغ (\d+(?:\.\d{1,2})?)$/, action:'paid' }]
    for (const pattern of patterns) {
      const match = text.match(pattern.regex); if (!match) continue
      if (!isOwner) { setMessage('أوامر الاستقبال الصوتية متاحة للمالك فقط.'); return }
      const fileNo = match[1], matches = appointments.filter(a => a.appointment_date === today() && String(a.patients?.file_number) === fileNo)
      if (matches.length !== 1) { setMessage(matches.length ? 'رقم الملف له أكثر من حجز اليوم؛ لم يتم تنفيذ شيء.' : 'لا يوجد حجز واحد مطابق لرقم الملف اليوم؛ لم يتم تنفيذ شيء.'); return }
      const appointment = matches[0]; let patch, label
      if (pattern.action === 'arrived') { if (appointment.is_arrived) { setMessage('الوصول مسجل بالفعل.'); return }; patch = { is_arrived:true, status:'arrived' }; label = 'تسجيل وصول الملف رقم '+fileNo }
      else if (pattern.action === 'entered') { if (!appointment.is_paid || appointment.entered_doctor) { setMessage('لا يمكن تسجيل الدخول للطبيب: تأكد أن الدفع مسجل وأن المريضة لم تدخل بالفعل.'); return }; patch = { entered_doctor:true, status:'with_doctor' }; label = 'تسجيل دخول الطبيب للملف رقم '+fileNo }
      else { const amount = Number(match[2]); if (!Number.isFinite(amount) || amount <= 0) { setMessage('المبلغ غير صالح؛ لم يتم تنفيذ شيء.'); return }; if (!appointment.is_arrived || appointment.is_paid) { setMessage('لا يمكن تسجيل الدفع قبل الوصول أو لأن الدفع مسجل بالفعل.'); return }; patch = { is_paid:true, payment_amount:amount, status:'paid' }; label = 'تسجيل دفع '+money(amount)+' جنيه للملف رقم '+fileNo }
      setPending({ kind:'update', id:appointment.id, patch, label }); setMessage('راجع رقم الملف والمبلغ قبل التأكيد.'); return
    }
    setMessage('لم أفهم الأمر. جرّب: إيه عندي النهارده؟ أو: ضيف حجز يوم 20/12/2026 عند الدكتور [الاسم].')
  }
  const start = () => {
    if (!audioConsent) { const accepted = window.confirm('قد يعالج المتصفح الصوت عبر خدمة خارج الجهاز لتحويله إلى نص. لا تقل أسماء المريضات أو أرقام ملفاتهن. عند إضافة حجز، اكتب اسم المريضة بنفسك في النموذج. هل توافق على تشغيل الميكروفون؟'); if (!accepted) { setMessage('لم يتم تشغيل الميكروفون.'); return }; setAudioConsent(true) }
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition
    if (!SpeechRecognition) { setMessage('التعرف الصوتي غير مدعوم في هذا المتصفح. جرّب متصفحًا يدعم Web Speech API.'); return }
    setPending(null); setHeard(''); setMessage('استمع الآن… قل أمرًا واحدًا فقط.')
    const recognition = new SpeechRecognition(); recognition.lang='ar-EG'; recognition.continuous=false; recognition.interimResults=false; recognition.maxAlternatives=1
    recognition.onstart=() => setListening(true); recognition.onerror=event => { setListening(false); setMessage(event.error==='not-allowed' ? 'اسمح للمتصفح باستخدام الميكروفون لتشغيل الأوامر الصوتية.' : 'تعذر التعرف على الصوت. حاول مرة أخرى.') }; recognition.onend=() => setListening(false)
    recognition.onresult=event => { const result=event.results?.[0]?.[0]; interpret(result?.transcript || '',result?.confidence) }; recognitionRef.current=recognition
    try { recognition.start() } catch { setListening(false); setMessage('تعذر تشغيل الميكروفون الآن. حاول مرة أخرى.') }
  }
  const confirm = async () => {
    if (!pending) return; const action=pending; setPending(null)
    if (action.kind==='navigate') onNavigate(action.section)
    else if (action.kind==='refresh') await onRefresh()
    else if (action.kind==='createAppointment') { onCreateAppointment({ appointment_date:action.appointment_date, assigned_doctor_id:action.assigned_doctor_id }); const reply='اتفتح نموذج الحجز. اكتب اسم المريضة وراجع البيانات قبل الحفظ.'; setMessage(reply); say(reply); return }
    else { const ok=await onUpdate(action.id,action.patch); if (!ok) { setMessage('لم يكتمل التحديث. راجع رسالة الخطأ.'); return } }
    setMessage('تم تنفيذ الأمر بعد تأكيدك.'); say('تم تنفيذ الأمر بعد تأكيدك.')
  }
  return <div className="voice-assistant">
    <button type="button" className="voice-start" onClick={listening ? () => recognitionRef.current?.stop() : start} aria-label="تشغيل الأمر الصوتي">{listening ? 'إيقاف الاستماع' : '🎙️ أمر صوتي'}</button>
    {(message || heard || pending) && <div className="voice-panel" role="status" aria-live="polite">
      {heard && <p><b>سمعت:</b> {heard}</p>}{message && <p>{message}</p>}
      {pending && <><p className="voice-command"><b>الأمر المفهوم:</b> {pending.label}</p><div className="voice-buttons"><button type="button" className="primary small-btn" onClick={confirm}>تأكيد</button><button type="button" className="secondary small-btn" onClick={() => { setPending(null); setMessage('تم إلغاء الأمر.') }}>إلغاء</button></div></>}
      <small>لا تقل أسماء المريضات أو أرقام ملفاتهن في الميكروفون. اكتب اسم المريضة داخل نموذج الحجز. قد يعالج المتصفح الصوت عبر خدمة تعرف خارج الجهاز.</small>
    </div>}</div>
}

function isPrivateVoiceText(value) {
  const text = String(value || '')
  return /(اسم\s*(المريضة|المريض)|رقم\s*الملف|ملف\s*رقم|رقم\s*(الهاتف|الموبايل)|تشخيص|تحاليل|تحليل|أشعة|روشتة|بيانات\s*(المريضة|المريض)|تاريخ\s*مرضي)/i.test(text)
    || /(?:\+?20|0)?1[0125]\d{8}/.test(text)
    || /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i.test(text)
    || /\b\d{7,}\b/.test(text)
}

function getLocalVoiceReply(value) {
  const q = normalizeVoiceText(String(value || '')).toLowerCase()
  if (isPrivateVoiceText(q) || /(المريضه|المريض|المرضى|ملفات المرضى|ملف مريض)/.test(q)) {
    return 'لحماية الخصوصية، لا أستقبل أسماء أو أرقام ملفات أو بيانات أو تفاصيل طبية. اسألني عن طريقة استخدام البرنامج فقط.'
  }
  if (/(السلام عليكم|اهلا|اهلين|مرحبا|صباح الخير|مساء الخير)/.test(q)) {
    return 'أهلًا بيك. أقدر أشرح لك طريقة استخدام أقسام البرنامج، مثل الحجوزات وزيارات اليوم والحسابات. اسألني عن القسم اللي محتاجه.'
  }
  if (/(الحجوزات|حجز|احجز|موعد)/.test(q)) {
    return 'قسم الحجوزات من القائمة الجانبية. حساب المالك يقدر يضيف حجزًا جديدًا ويحدد الطبيب والموعد. افتح الحجوزات ثم اضغط على زر حجز جديد.'
  }
  if (/(زيارات اليوم|زيارة اليوم)/.test(q)) {
    return 'افتح قسم زيارات اليوم من القائمة الجانبية لمراجعة الزيارات المسجلة لهذا اليوم.'
  }
  if (/(ملفات المرضى|ملف جديد|اضافه ملف|إضافة ملف)/.test(q)) {
    return 'افتح قسم ملفات المرضى. لإضافة ملف جديد اضغط على زر ملف جديد، ثم أدخل البيانات المطلوبة داخل البرنامج. لا تذكر أي بيانات مريضة هنا في المحادثة.'
  }
  if (/(الزيارات|زيارة|متابعه|متابعة)/.test(q)) {
    return 'قسم الزيارات الطبية المسجلة يعرض الزيارات السابقة. ويمكن فتح الملف من زر فتح الملف داخل قائمة الزيارات.'
  }
  if (/(الاجراءات|الإجراءات)/.test(q)) {
    return 'افتح قسم سجل الإجراءات من القائمة الجانبية لمراجعة الإجراءات المسجلة.'
  }
  if (/(الحسابات|الماليه|المالية|فلوس|مقبوضات)/.test(q)) {
    return 'قسم الحسابات متاح لحساب المالك، ويعرض ملخص المبالغ والسجلات المالية. حساب الطبيب لا تظهر له صفحة الحسابات.'
  }
  if (/(حسابي|بيانات الحساب|تسجيل الخروج)/.test(q)) {
    return 'افتح قسم حسابي من القائمة الجانبية لمراجعة بيانات الحساب أو تسجيل الخروج.'
  }
  if (/(تحديث|اعاده تحميل|إعادة تحميل)/.test(q)) {
    return 'اضغط زر تحديث الموجود أعلى الصفحة لإعادة تحميل بيانات البرنامج.'
  }
  if (/(الميكروفون|الصوت|مش سامع|مش شغال)/.test(q)) {
    return 'اضغط على زر الميكروفون واسمح للمتصفح باستخدامه. لو التعرف على الكلام غير مدعوم، اكتب سؤالك في مربع الكتابة. قد يستخدم المتصفح خدمة خارجية لتحويل الصوت إلى نص.'
  }
  if (/(بتعمل ايه|تساعدني|مساعد|تقدر تعمل)/.test(q)) {
    return 'أنا مساعد إرشادي بسيط داخل البرنامج. أشرح الأقسام وطريقة استخدامها، لكن لا أفتح ملفات ولا أغيّر بيانات ولا أقدم نصائح طبية.'
  }
  return 'أقدر أساعدك في الأسئلة الشائعة عن الحجوزات وزيارات اليوم وملفات المرضى والإجراءات والحسابات. جرّب تسألني عن واحد من الأقسام دي. أنا لا أستخدم ذكاءً اصطناعيًا خارجيًا ولا أجيب عن أسئلة عامة خارج المساعدة المحددة.'
}

function VoiceChatAssistant() {
  const [open, setOpen] = useState(false)
  const [messages, setMessages] = useState([])
  const [draft, setDraft] = useState('')
  const [listening, setListening] = useState(false)
  const [status, setStatus] = useState('')
  const recognitionRef = useRef(null)
  const messagesRef = useRef([])
  useEffect(() => { messagesRef.current = messages }, [messages])
  useEffect(() => () => {
    try { recognitionRef.current?.abort() } catch {}
    try { window.speechSynthesis?.cancel() } catch {}
  }, [])

  const speak = value => {
    if (!('speechSynthesis' in window) || typeof SpeechSynthesisUtterance === 'undefined') {
      setStatus('الرد ظهر مكتوبًا، لكن القراءة الصوتية غير مدعومة في هذا المتصفح.')
      return
    }
    window.speechSynthesis.cancel()
    const utterance = new SpeechSynthesisUtterance(value)
    utterance.lang = 'ar-EG'
    utterance.rate = 1
    utterance.onend = () => {}
    window.speechSynthesis.speak(utterance)
  }

  const sendMessage = value => {
    const content = String(value || '').trim()
    if (!content) return
    if (isPrivateVoiceText(content) || /(المريضه|المريض|المرضى|ملفات المرضى|ملف مريض)/.test(normalizeVoiceText(content))) {
      setStatus('لم يتم استخدام الكلام. لا تدخل أسماء أو أرقام ملفات أو بيانات أو تفاصيل طبية.')
      return
    }
    const answer = getLocalVoiceReply(content)
    const updated = [...messagesRef.current, { role: 'user', content }, { role: 'assistant', content: answer }].slice(-8)
    messagesRef.current = updated
    setMessages(updated)
    setDraft('')
    setStatus('')
    speak(answer)
  }

  const startListening = () => {
    if (listening) {
      try { recognitionRef.current?.stop() } catch {}
      return
    }
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition
    if (!SpeechRecognition) {
      setStatus('التعرف على الكلام غير متاح في هذا المتصفح. يمكنك الكتابة بدلًا من التحدث.')
      return
    }
    const accepted = window.confirm('قد يعالج المتصفح الصوت عبر خدمة التعرف على الكلام التابعة له لتحويله إلى نص. لن نرسل المحادثة إلى خدمة ذكاء اصطناعي، ولا تذكر أي بيانات تخص المريضات. هل تريد تشغيل الميكروفون؟')
    if (!accepted) {
      setStatus('لم يتم تشغيل الميكروفون.')
      return
    }
    window.speechSynthesis?.cancel()
    const recognition = new SpeechRecognition()
    recognition.lang = 'ar-EG'
    recognition.continuous = false
    recognition.interimResults = false
    recognition.maxAlternatives = 1
    recognition.onstart = () => { setListening(true); setStatus('استمع الآن…') }
    recognition.onerror = event => {
      setListening(false)
      setStatus(event.error === 'not-allowed' ? 'اسمح للمتصفح باستخدام الميكروفون.' : 'لم أتمكن من سماعك. حاول مرة أخرى.')
    }
    recognition.onend = () => setListening(false)
    recognition.onresult = event => {
      const spoken = event.results?.[0]?.[0]?.transcript || ''
      setDraft(spoken)
      sendMessage(spoken)
    }
    recognitionRef.current = recognition
    try { recognition.start() } catch {
      setListening(false)
      setStatus('تعذر تشغيل الميكروفون الآن.')
    }
  }

  return <div className="voice-chat">
    <button type="button" className="voice-chat-trigger" onClick={() => setOpen(value => !value)} aria-expanded={open}>🎧 محادثة صوتية</button>
    {open && <section className="voice-chat-panel" aria-label="المساعد الصوتي">
      <div className="voice-chat-heading">
        <div><b>المساعد الصوتي المجاني</b><small>إرشادات محلية لا تستخدم خدمة ذكاء اصطناعي</small></div>
        <button type="button" className="voice-chat-close" onClick={() => { setOpen(false); recognitionRef.current?.stop(); window.speechSynthesis?.cancel() }} aria-label="إغلاق">×</button>
      </div>
      <div className="voice-chat-privacy">لا تدخل أسماء المريضات أو أرقام الملفات أو أي بيانات طبية. ردود المساعد محفوظة داخل التطبيق ولا تُرسل إلى خدمة ذكاء اصطناعي. عند استخدام الميكروفون، قد يستخدم المتصفح خدمة خارجية لتحويل الصوت إلى نص.</div>
      <div className="voice-chat-messages">
        {messages.length === 0 && <p className="voice-chat-empty">أهلًا! أقدر أشرح لك طريقة استخدام أقسام البرنامج، من غير الاطلاع على بيانات المرضى.</p>}
        {messages.map((message, index) => <div key={index} className={message.role === 'user' ? 'voice-chat-message user' : 'voice-chat-message assistant'}>{message.content}</div>)}
      </div>
      <form className="voice-chat-form" onSubmit={event => { event.preventDefault(); sendMessage(draft) }}>
        <input value={draft} onChange={event => setDraft(event.target.value)} placeholder="اكتب سؤالك عن البرنامج…" maxLength={500} />
        <button type="button" className={listening ? 'voice-chat-mic active' : 'voice-chat-mic'} onClick={startListening}>{listening ? 'إيقاف' : '🎙️'}</button>
        <button type="submit" className="primary" disabled={!draft.trim()}>إرسال</button>
      </form>
      {status && <p className="voice-chat-status" role="status">{status}</p>}
      <div className="voice-chat-footer"><button type="button" className="text-button" onClick={() => { setMessages([]); messagesRef.current = []; setDraft(''); setStatus('تم مسح المحادثة من هذه الشاشة.'); window.speechSynthesis?.cancel() }}>مسح المحادثة</button><small>الردود محلية، والصوت يتحول إلى نص عبر المتصفح.</small></div>
    </section>}
  </div>
}
function Stat({ label, value }) { return <div className="stat"><small>{label}</small><strong>{value}</strong></div> }
function PatientList({ patients, members, isOwner, onOpen, onEdit }) {
  if (!patients.length) return <p className="muted empty">لا توجد ملفات مطابقة حتى الآن.</p>
  return <div className="table-wrap"><table><thead><tr><th>رقم الملف</th><th>اسم المريضة</th><th>الهاتف</th><th>القسم</th><th>الطبيب</th><th>موعد قادم</th><th></th></tr></thead><tbody>{patients.map(p => <tr key={p.id}><td>{p.file_number}</td><td><button className="text-button" onClick={() => onOpen(p)}>{p.full_name}</button></td><td>{p.phone || '—'}</td><td>{p.section === 'pregnancy' ? 'متابعة حمل' : 'نساء'}</td><td>{members.find(m => m.user_id === p.assigned_doctor_id)?.doctor_name || members.find(m => m.user_id === p.assigned_doctor_id)?.full_name || (isOwner ? '—' : 'ملفك')}</td><td>{dateLabel(p.next_visit_date)}</td><td><button className="secondary small-btn" onClick={() => onEdit(p)}>تعديل</button></td></tr>)}</tbody></table></div>
}
function VisitList({ visits, onOpen }) {
  if (!visits.length) return <p className="muted empty">لا توجد مواعيد مسجلة.</p>
  return <div className="table-wrap"><table><thead><tr><th>المريضة</th><th>التاريخ</th><th>نوع الزيارة</th><th>موعد المتابعة</th><th></th></tr></thead><tbody>{visits.map(v => <tr key={v.id}><td>{v.patients?.full_name || '—'}</td><td>{dateLabel(v.visit_date)}</td><td>{v.visit_type === 'new' ? 'جديدة' : 'متابعة'}</td><td>{dateLabel(v.next_visit_date)}</td><td><button className="secondary small-btn" onClick={() => onOpen(v)}>فتح الملف</button></td></tr>)}</tbody></table></div>
}
function PatientDetails({ patient, detail, isOwner, onBack, onAdd, onUpload, onOpenFile, onDelete }) {
  return <section className="panel detail-panel"><div className="section-head"><div><button className="text-button" onClick={onBack}>← رجوع للملفات</button><h2>{patient.full_name}</h2><p className="muted">رقم الملف: {patient.file_number} · {patient.section === 'pregnancy' ? 'متابعة حمل' : 'نساء'} · {patient.phone || 'لا يوجد هاتف'}</p></div>{isOwner && <button className="danger" onClick={onDelete}>حذف الملف</button>}</div>
    <div className="action-row"><button className="primary compact" onClick={() => onAdd('visit')}>+ تسجيل زيارة</button><button className="secondary" onClick={() => onAdd('procedure')}>+ إجراء</button>{isOwner && <button className="secondary" onClick={() => onAdd('finance')}>+ قيد مالي</button>}</div>
    <div className="detail-grid"><section><h3>الملاحظات</h3><p>{patient.notes || 'لا توجد ملاحظات'}</p><h3>الزيارات السابقة</h3>{detail.visits.map(v => <article className="record" key={v.id}><b>{dateLabel(v.visit_date)} · {v.visit_type === 'new' ? 'جديدة' : 'متابعة'}</b><p>{v.notes || 'بدون ملاحظات'}</p><small>الموعد القادم: {dateLabel(v.next_visit_date)}</small></article>)}</section>
    <section><h3>الإجراءات</h3>{detail.procedures.map(p => <article className="record" key={p.id}><b>{p.procedure_name}</b><small>{dateLabel(p.procedure_date)}</small><p>{p.details || ''}</p></article>)}<h3>المرفقات</h3><label className="upload-label">إضافة صور أو ملفات<input type="file" multiple accept="image/jpeg,image/png,image/webp,application/pdf" onChange={onUpload} /></label>{detail.attachments.map(a => <button className="file-link" key={a.id} onClick={() => onOpenFile(a)}>{a.file_name} ↗</button>)}</section></div>
    {isOwner && <section className="finance-detail"><h3>الحسابات</h3>{detail.finance.map(f => <div className="record" key={f.id}><b>{f.entry_type === 'payment' ? 'دفعة' : f.entry_type === 'procedure' ? 'إجراء' : 'كشف'} · {money(f.amount)} ج.م</b><small>{dateLabel(f.entry_date)}</small><p>{f.description || ''}</p></div>)}</section>}
  </section>
}
function Modal({ form, setForm, members, isOwner, onClose, onSubmit, busy }) {
  const change = (k, v) => setForm(old => ({ ...old, [k]: v }))
  const field = (label, key, type='text') => <label>{label}<input type={type} value={form[key] || ''} onChange={e => change(key, e.target.value)} /></label>
  return <div className="modal-backdrop"><form className="modal-card" onSubmit={onSubmit}><div className="section-head"><h2>{form.kind === 'visit' ? 'تسجيل زيارة' : form.kind === 'procedure' ? 'إضافة إجراء' : form.kind === 'finance' ? 'إضافة قيد مالي' : form.id ? 'تعديل ملف' : 'ملف مريضة جديد'}</h2><button type="button" className="text-button" onClick={onClose}>إغلاق ×</button></div>
    {!form.kind ? <>{field('اسم المريضة','full_name')}{field('رقم الهاتف','phone','tel')}<label>القسم<select value={form.section} onChange={e => change('section',e.target.value)}><option value="pregnancy">متابعة حمل</option><option value="women">نساء</option></select></label>{field('موعد الزيارة القادمة','next_visit_date','date')}<label>ملاحظات<textarea value={form.notes || ''} onChange={e => change('notes',e.target.value)} rows="3" /></label>{isOwner && <label>الطبيب المسؤول<select value={form.assigned_doctor_id || ''} onChange={e => change('assigned_doctor_id',e.target.value)}>{members.filter(m => m.role === 'doctor' && m.is_active).map(m => <option value={m.user_id} key={m.user_id}>{m.doctor_name || m.full_name}</option>)}</select></label>}</>
    : form.kind === 'visit' ? <>{field('تاريخ الزيارة','visit_date','date')}<label>نوع الزيارة<select value={form.visit_type} onChange={e => change('visit_type',e.target.value)}><option value="new">جديدة</option><option value="follow_up">متابعة</option></select></label>{field('موعد الزيارة القادمة','next_visit_date','date')}<label>ملاحظات الزيارة<textarea rows="4" value={form.notes || ''} onChange={e => change('notes',e.target.value)} /></label></>
    : form.kind === 'procedure' ? <>{field('اسم الإجراء','procedure_name')}{field('تاريخ الإجراء','procedure_date','date')}<label>التفاصيل<textarea rows="3" value={form.details || ''} onChange={e => change('details',e.target.value)} /></label></>
    : <><label>نوع القيد<select value={form.entry_type} onChange={e => change('entry_type',e.target.value)}><option value="consultation">كشف</option><option value="procedure">إجراء</option><option value="payment">دفعة</option></select></label>{field('القيمة بالجنيه','amount','number')}{field('التاريخ','entry_date','date')}{field('التفاصيل','description')}</>}
    <button className="primary" disabled={busy}>{busy ? 'جارٍ الحفظ…' : 'حفظ'}</button>
  </form></div>
}
