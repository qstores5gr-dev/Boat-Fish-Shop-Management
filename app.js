const $=s=>document.querySelector(s), $$=s=>[...document.querySelectorAll(s)], money=n=>'රු. '+Number(n||0).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2}), num=v=>Math.max(0,Number(v)||0), today=()=>new Date().toISOString().slice(0,10), uid=()=>Date.now().toString(36)+Math.random().toString(36).slice(2,6);
const defaultData=()=>({batches:[],customers:[],suppliers:[],bills:[],expenses:[],income:[],audit:[],settings:{profitPerKg:300,shopName:'බෝට්ටු කරවල වෙළඳසැල',address:'වැලිකඩ, අධිකාරිගම'},nextInvoice:1});
let db=load(),user='KING',page='dashboard',calc='0',cart=[],selectedFish='',weightConfirmed=false;
function load(){try{return JSON.parse(localStorage.getItem('boatFishDB'))||defaultData()}catch(e){return defaultData()}}
function save(){localStorage.setItem('boatFishDB',JSON.stringify(db));scheduleCloudSave()}
function log(action,detail=''){db.audit.unshift({id:uid(),date:new Date().toISOString(),user,action,detail});db.audit=db.audit.slice(0,300);save()}
function toast(s){const t=$('#toast');t.textContent=s;t.classList.add('show');setTimeout(()=>t.classList.remove('show'),2600)}
const names={dashboard:'Dashboard',pos:'විකුණුම් / POS',purchases:'මිලදී ගැනීම්',stock:'තොග කළමනාකරණය',customers:'පාරිභෝගික ණය',suppliers:'සැපයුම්කරුවන්',bills:'බිල්පත්',expenses:'ආදායම් / වියදම්',reports:'ව්‍යාපාර වාර්තා',users:'පරිශීලකයන්',settings:'සැකසුම්'};
const SUPABASE_URL='https://akncgvkvtnifyrdggrxy.supabase.co';
const SUPABASE_PUBLISHABLE_KEY='sb_publishable_gvklV82QR-Hk2xtqV4gWPA_5WuroNc7';
const supabaseClient=window.supabase?.createClient(SUPABASE_URL,SUPABASE_PUBLISHABLE_KEY);
let cloudReady=false,cloudRevision=0,cloudDirty=false,cloudSaving=false,cloudConflict=false,cloudSaveTimer=null,cloudChannel=null;
function showAuthPanel(mode,message=''){
  $('#auth-login-panel').hidden=mode!=='login';
  $('#identity-panel').hidden=mode!=='identity';
  $('#auth-message').textContent=message;
}
function enter(u){user=u;localStorage.setItem('boatFishUser',u);$('#login-screen').classList.add('hidden');$('#app').classList.remove('hidden');$('#active-user').textContent=u;$('#user-dot').className='user-dot '+u.toLowerCase();show('dashboard')}
$$('.user-choice').forEach(b=>b.onclick=()=>enter(b.dataset.user));
$('#user-pill').onclick=()=>{$('#app').classList.add('hidden');$('#login-screen').classList.remove('hidden');showAuthPanel('identity','Cloud ගිණුම සම්බන්ධයි. KING හෝ QUEEN තෝරන්න.')};
$('#auth-form').onsubmit=async e=>{
  e.preventDefault();
  if(!supabaseClient)return showAuthPanel('login','Supabase library එක load වුණේ නැහැ. Internet සම්බන්ධතාව පරීක්ෂා කරන්න.');
  const submit=$('#auth-submit');submit.disabled=true;submit.textContent='පිවිසෙමින්...';
  const email=$('#auth-email').value.trim(),password=$('#auth-password').value;
  try{
    const {data,error}=await supabaseClient.auth.signInWithPassword({email,password});
    submit.disabled=false;submit.textContent='ඇතුළු වන්න';
    if(error){
      console.error('Supabase login error:',error);
      return showAuthPanel('login','පිවිසුම අසාර්ථකයි: '+(error.message||'නැවත උත්සාහ කරන්න'));
    }
    const ok=await prepareCloud(data.user);
    if(ok)showAuthPanel('identity','සාර්ථකව Cloud එකට සම්බන්ධ වුණා. KING හෝ QUEEN තෝරන්න.');
  }catch(err){
    submit.disabled=false;submit.textContent='ඇතුළු වන්න';
    console.error('Login request error:',err);
    showAuthPanel('login','සම්බන්ධතා දෝෂයක්: '+(err.message||'Internet සම්බන්ධතාව පරීක්ෂා කරන්න.'));
  }
};
$('#auth-signout').onclick=async()=>{
  if(supabaseClient)await supabaseClient.auth.signOut();
  cloudReady=false;cloudDirty=false;cloudConflict=false;
  if(cloudChannel){await supabaseClient.removeChannel(cloudChannel);cloudChannel=null}
  showAuthPanel('login','ඔබ මෙම උපාංගයෙන් පිටවී ඇත.');
};
async function prepareCloud(authUser){
  try{
    const {data:member,error:memberError}=await supabaseClient.from('shop_members').select('shop_id,role').eq('user_id',authUser.id).maybeSingle();
    if(memberError||!member){await supabaseClient.auth.signOut();showAuthPanel('login','මෙම Email එකට කඩේ අවසරය නැහැ.');return false}
    const {data:row,error}=await supabaseClient.from('shop_state').select('data,revision').eq('id',member.shop_id).single();
    if(error)throw error;
    const localRaw=localStorage.getItem('boatFishDB');
    const cloudEmpty=!row.data||Object.keys(row.data).length===0;
    if(cloudEmpty){
      if(localRaw&&!localStorage.getItem('boatFishDB_before_cloud'))localStorage.setItem('boatFishDB_before_cloud',localRaw);
      db=defaultData();
    }else{
      db={...defaultData(),...row.data};
    }
    localStorage.setItem('boatFishDB',JSON.stringify(db));
    cloudRevision=Number(row.revision)||0;cloudReady=true;cloudDirty=false;cloudConflict=false;
    if(cloudEmpty)scheduleCloudSave();
    if(cloudChannel)await supabaseClient.removeChannel(cloudChannel);
    cloudChannel=supabaseClient.channel('shop-state-live')
      .on('postgres_changes',{event:'UPDATE',schema:'public',table:'shop_state',filter:'id=eq.'+member.shop_id},payload=>{
        const fresh=payload.new;
        if(!fresh||Number(fresh.revision)<=cloudRevision)return;
        if(cloudDirty||cloudSaving){cloudConflict=true;toast('අනෙක් උපාංගයේ දත්ත වෙනස් වී ඇත. සමමුහුර්ත කිරීම තාවකාලිකව නතර කළා. Refresh කර නැවත උත්සාහ කරන්න.');return}
        db={...defaultData(),...(fresh.data||{})};cloudRevision=Number(fresh.revision)||0;
        localStorage.setItem('boatFishDB',JSON.stringify(db));
        if(!$('#app').classList.contains('hidden'))render();
        toast('අලුත් Cloud දත්ත ලැබුණා');
      }).subscribe();
    return true;
  }catch(err){
    cloudReady=false;
    showAuthPanel('login','Cloud සම්බන්ධතාවයේ ගැටලුවක්: '+(err.message||'නැවත උත්සාහ කරන්න'));
    return false;
  }
}
function scheduleCloudSave(){
  if(!cloudReady||cloudConflict)return;
  cloudDirty=true;clearTimeout(cloudSaveTimer);
  cloudSaveTimer=setTimeout(pushCloudData,650);
}
async function pushCloudData(){
  if(!cloudReady||!cloudDirty||cloudSaving||cloudConflict)return;
  cloudSaving=true;
  const snapshot=JSON.parse(JSON.stringify(db)),expected=cloudRevision;
  const {data,error}=await supabaseClient.rpc('save_shop_state',{p_expected_revision:expected,p_data:snapshot});
  cloudSaving=false;
  if(error){cloudConflict=true;toast('Cloud Sync දෝෂයක්: '+error.message);return}
  if(!data||!data.length){
    cloudConflict=true;
    toast('වෙනත් උපාංගයක දත්ත වෙනස් වී ඇත. මේ උපාංගයේ වෙනස්කම් Cloud එකට යැවීම නතර කළා. Refresh කර නවතම දත්ත ලබාගන්න.');
    return;
  }
  cloudRevision=Number(data[0].new_revision)||expected+1;
  cloudDirty=false;
  if(JSON.stringify(db)!==JSON.stringify(snapshot))scheduleCloudSave();
}
function enterWithExistingSession(){
  if(!supabaseClient){showAuthPanel('login','Supabase library එක load වුණේ නැහැ. Internet සම්බන්ධතාව පරීක්ෂා කරන්න.');return}
  supabaseClient.auth.getSession().then(async({data,error})=>{
    if(error||!data.session){showAuthPanel('login','ඔබගේ Email සහ Password භාවිතයෙන් පිවිසෙන්න.');return}
    const ok=await prepareCloud(data.session.user);
    if(ok)showAuthPanel('identity','ඔබ දැනටමත් Cloud එකට පිවිසී ඇත. KING හෝ QUEEN තෝරන්න.');
  });
}
enterWithExistingSession();
$('#menu-toggle').onclick=()=>$('#sidebar').classList.toggle('open');
$$('.nav-item').forEach(b=>b.onclick=()=>show(b.dataset.page));
function show(p){page=p;$('#page-heading').textContent=names[p];$$('.nav-item').forEach(b=>b.classList.toggle('active',b.dataset.page===p));$('#sidebar').classList.remove('open');render()}
function go(p){show(p)}
function shell(title,sub,body){return '<div class="page-head"><div><p class="eyebrow">SHOP MANAGEMENT</p><h1>'+title+'</h1><p class="muted">'+(sub||'')+'</p></div></div>'+body}
function field(label,name,type='text',placeholder='',required=false){return '<label class="field"><span>'+label+'</span><input name="'+name+'" type="'+type+'" placeholder="'+placeholder+'" '+(required?'required':'')+'></label>'}
function selectField(label,name,options,required=false){return '<label class="field"><span>'+label+'</span><select name="'+name+'" '+(required?'required':'')+'>'+options.map(o=>'<option value="'+o[0]+'">'+o[1]+'</option>').join('')+'</select></label>'}
function btn(text,cls='primary',type='submit'){return '<button class="btn '+cls+'" type="'+type+'">'+text+'</button>'}
function empty(msg){return '<div class="empty-box">'+msg+'</div>'}
function stockByName(n){return db.batches.filter(b=>b.name===n&&b.remaining>0).reduce((s,b)=>s+b.remaining,0)}
function fishNames(){return [...new Set(db.batches.map(b=>b.name))]}
function dashboard(){let sales=db.bills.filter(b=>b.date===today()),total=sales.reduce((s,b)=>s+b.total,0),weight=sales.reduce((s,b)=>s+b.weight,0),gross=sales.reduce((s,b)=>s+b.profit,0),costs=db.expenses.filter(e=>e.date===today()).reduce((s,e)=>s+e.amount,0);return shell('ආයුබෝවන්, '+user+' 👋','අද වෙළඳසැලේ තත්ත්වය',`<div class="dashboard-page"><div class="stats-grid"><article class="stat-card"><p>අද විකුණුම්</p><strong>${money(total)}</strong></article><article class="stat-card"><p>විකුණුම් බර</p><strong>${weight.toFixed(2)} kg</strong></article><article class="stat-card"><p>දළ ලාභය</p><strong>${money(gross)}</strong></article><article class="stat-card"><p>ශුද්ධ ලාභය</p><strong>${money(gross-costs)}</strong></article></div><div class="action-grid"><button class="quick-action" data-go="pos">＋ නව විකුණුම</button><button class="quick-action" data-go="purchases">＋ තොග මිලදී ගැනීම</button><button class="quick-action" data-go="customers">♙ පාරිභෝගික ණය</button><button class="quick-action" data-go="reports">▥ වාර්තා</button></div><div class="panel"><h2>අද ක්‍රියාකාරකම්</h2>${db.audit.slice(0,6).map(a=>'<p class="activity-line"><b>'+a.user+'</b> · '+a.action+' <small>'+new Date(a.date).toLocaleString()+'</small></p>').join('')||empty('තවම ක්‍රියාකාරකම් නැත')}</div><div class="notice">Cloud Sync සක්‍රියයි. දත්ත Cloud එකේ සුරැකේ; ආරක්ෂාව සඳහා JSON බැකප් එකක්ද නිතර ලබාගන්න.</div></div>`)}
function purchaseLineHTML(){return '<div class="purchase-line"><input name="fish" placeholder="කරවල වර්ගය" required><input name="kg" type="number" step=".001" min=".001" placeholder="බර (kg)" required><input name="costPerKg" type="number" step=".01" min="0" placeholder="මිලදී ගත් මිල / kg" required><input name="profitPerKg" type="number" step=".01" min="0" value="'+num(db.settings.profitPerKg)+'" placeholder="ලාභය / kg" required><div class="purchase-line-preview">COD සමඟ වියදම: — · විකුණුම් මිල: —</div><button type="button" class="text-btn remove-line">× ඉවත් කරන්න</button></div>'}
function updatePurchasePreview(){
 const form=$('#purchase-form');if(!form)return;
 const rows=$('#purchase-lines .purchase-line'),totalKg=rows.reduce((s,r)=>s+num(r.querySelector('[name=kg]').value),0),cod=num(form.elements.cod.value),codPerKg=totalKg?cod/totalKg:0;
 rows.forEach(r=>{const cost=num(r.querySelector('[name=costPerKg]').value),profit=num(r.querySelector('[name=profitPerKg]').value),out=r.querySelector('.purchase-line-preview');out.textContent=totalKg&&r.querySelector('[name=kg]').value&&r.querySelector('[name=costPerKg]').value?'COD සමඟ වියදම: '+money(cost+codPerKg)+' / kg  ·  විකුණුම් මිල: '+money(cost+codPerKg+profit)+' / kg':'COD සමඟ වියදම: — · විකුණුම් මිල: —'});
 const summary=$('#purchase-preview-summary');if(summary)summary.textContent='මුළු බර: '+totalKg.toFixed(3)+' kg  ·  COD / kg: '+money(codPerKg);
}
function purchasePage(){return shell('තොග මිලදී ගැනීම්','එක් එක් කරවල වර්ගයේ මිලදී ගත් මිල සහ ලාභය වෙන වෙනම ඇතුළත් කරන්න. COD මුළු kg ප්‍රමාණයට සමානව බෙදේ.',`<form id="purchase-form" class="panel form-panel"><div class="form-grid">${field('සැපයුම්කරු','supplier','text','නම')}<label class="field"><span>දිනය</span><input name="date" type="date" value="${today()}" required></label>${field('මුළු COD / ප්‍රවාහන ගාස්තුව (රු.)','cod','number','0')}</div><h3>මිලදී ගත් කරවල වර්ග</h3><div class="purchase-line-head"><span>කරවල වර්ගය</span><span>බර kg</span><span>මිලදී ගත් මිල / kg</span><span>ලාභය / kg</span></div><div id="purchase-lines">${purchaseLineHTML()}</div><div id="purchase-preview-summary" class="purchase-preview-summary">මුළු බර: 0.000 kg · COD / kg: රු. 0.00</div><div class="form-actions"><button type="button" class="btn secondary" id="add-line">＋ තවත් වර්ගයක්</button>${btn('මිලදී ගැනීම සුරකින්න')}</div></form><div class="panel"><h3>මිලදී ගැනීම් ඉතිහාසය</h3>${table(['දිනය','වර්ගය','බර','පිරිවැය/kg','ලාභය/kg','විකුණුම් මිල/kg','ඉතිරි බර'],db.batches.map(b=>[b.date,b.name,b.kg.toFixed(2)+' kg',money(b.costPerKg),money(b.profitPerKg??db.settings.profitPerKg),money(b.costPerKg+num(b.profitPerKg??db.settings.profitPerKg)),b.remaining.toFixed(2)+' kg']))}</div>`)}
function table(head,rows){if(!rows.length)return empty('තොරතුරු තවම නැත');return '<div class="table-wrap"><table><thead><tr>'+head.map(h=>'<th>'+h+'</th>').join('')+'</tr></thead><tbody>'+rows.map(r=>'<tr>'+r.map(c=>'<td>'+c+'</td>').join('')+'</tr>').join('')+'</tbody></table></div>'}
function posPage(){let ns=fishNames();return shell('විකුණුම් / POS','කරවල වර්ගය තෝරන්න. බර ඇතුළත් කිරීමට කැල්කියුලේටරය විවෘත කරන්න.',`<div class="pos-layout"><section class="panel pos-main-panel"><h3>කරවල වර්ග</h3><div class="fish-list">${ns.map(n=>'<button class="fish-btn '+(selectedFish===n?'chosen':'')+'" data-fish="'+n+'"><b>'+n+'</b><small>ඉතිරි '+stockByName(n).toFixed(2)+' kg</small></button>').join('')||empty('පළමුව මිලදී ගැනීම් පිටුවෙන් තොග ඇතුළත් කරන්න')}</div><div class="divider"></div><h3>පාරිභෝගිකයා</h3><select id="pos-customer"><option value="">සාමාන්‍ය පාරිභෝගිකයා</option>${db.customers.map(c=>'<option value="'+c.id+'">'+c.name+' · '+c.id+'</option>').join('')}</select><button class="btn primary full mobile-calc-open" id="open-calculator">⌨️ බර ඇතුළත් කරන්න</button></section><section class="panel calculator"><div class="calc-drawer-head"><strong>බර ඇතුළත් කරන්න</strong><button type="button" class="calc-close" id="close-calculator" aria-label="Close">×</button></div><div class="calc-display"><small id="calc-label">${selectedFish||'බර / kg'}</small><strong id="calc-value">${calc}</strong></div><div class="calc-keys">${['7','8','9','⌫','4','5','6','C','1','2','3','00','0','.','000','✓'].map(k=>'<button class="calc-key '+(k==='⌫'?'delete':k==='C'?'clear':k==='✓'?'confirm':'')+'" data-key="'+k+'">'+k+'</button>').join('')}</div></section></div><div class="weight-entry-row"><div><small>ඇතුළත් කළ බර</small><strong id="confirmed-weight">${weightConfirmed?calc+' kg':'—'}</strong></div><button class="btn primary" id="add-cart">තොගයට එක් කරන්න</button></div><div class="panel"><h3>විකුණුම් ලැයිස්තුව</h3><div id="cart-view">${cartView()}</div><div class="form-grid payment-grid"><label class="field"><span>ගෙවීමේ ක්‍රමය</span><select id="pay-type"><option value="cash">මුදල්</option><option value="credit">ණයට</option><option value="partial">කොටසක් ගෙවීම</option></select></label><label class="field"><span>දැන් ගෙවන මුදල (රු.)</span><input id="paid-now" type="number" min="0" step=".01" value="0"></label></div><div class="cart-total" id="cart-total">මුළු එකතුව: ${money(cart.reduce((s,x)=>s+x.total,0))}</div><button class="btn success full" id="complete-sale">විකිණීම සම්පූර්ණ කර බිල්පත සකස් කරන්න</button></div>`)}
function cartView(){return cart.length?table(['වර්ගය / Batch','බර','මිල/kg','එකතුව',''],cart.map((x,i)=>[x.name+' · '+x.batch.slice(-4),x.kg.toFixed(3)+' kg',money(x.price),money(x.total),'<button class="text-btn" data-remove="'+i+'">ඉවත්</button>'])):empty('විකුණුම් ලැයිස්තුව හිස්ය')}
function stockPage(){return shell('තොග කළමනාකරණය','Batch අනුව ඉතිරි තොග සහ විකුණුම් පිරිවැය.',`<div class="stats-grid"><article class="stat-card"><p>තොග වර්ග</p><strong>${fishNames().length}</strong></article><article class="stat-card"><p>මුළු ඉතිරි බර</p><strong>${db.batches.reduce((s,b)=>s+b.remaining,0).toFixed(2)} kg</strong></article></div><div class="panel"><h3>Batch තොග</h3>${table(['Batch','දිනය','වර්ගය','ආරම්භක බර','ඉතිරි බර','පිරිවැය/kg'],db.batches.map(b=>[b.id.slice(-5),b.date,b.name,b.kg.toFixed(2)+' kg',b.remaining.toFixed(2)+' kg',money(b.costPerKg)]))}</div><form id="adjust-form" class="panel form-panel"><h3>තොග අඩු කිරීම / හානි සටහන</h3><div class="form-grid"><label class="field"><span>Batch එක</span><select name="batch">${db.batches.filter(b=>b.remaining>0).map(b=>'<option value="'+b.id+'">'+b.name+' · '+b.remaining.toFixed(2)+' kg</option>').join('')}</select></label>${field('අඩු කරන බර (kg)','kg','number','0.00',true)}${field('හේතුව','reason','text','හානි / බර අඩුවීම',true)}</div>${btn('තොගය යාවත්කාලීන කරන්න')}</form>`)}
function customerPage(){return shell('පාරිභෝගික ණය','පැරණි ශේෂ opening balance ලෙස ඇතුළත් කරන්න. ඒවා විකුණුම් ආදායමක් නොවේ.',`<form id="customer-form" class="panel form-panel"><h3>නව පාරිභෝගිකයෙක් / පැරණි ණය</h3><div class="form-grid">${field('නම','name','text','පාරිභෝගික නම',true)}${field('දුරකථන (අත්‍යවශ්‍ය නැත)','phone','tel','')}${field('ආරම්භක ණය ශේෂය (රු.)','opening','number','0')}</div>${btn('පාරිභෝගිකයා සුරකින්න')}</form><div class="panel"><h3>පාරිභෝගික ලෙජරය</h3>${table(['ID','නම','දුරකථන','ණය ශේෂය','ගෙවීම'],db.customers.map(c=>[c.id.slice(-6),c.name,c.phone||'—',money(c.balance),'<button class="text-btn" data-pay-customer="'+c.id+'">ගෙවීමක් සටහන් කරන්න</button>']))}</div><div id="customer-pay-area"></div>`)}
function supplierPage(){return shell('සැපයුම්කරුවන්','සැපයුම්කරුවන්ට ගෙවිය යුතු ශේෂ සහ පැරණි ණය.',`<form id="supplier-form" class="panel form-panel"><h3>සැපයුම්කරු / පැරණි ගෙවිය යුතු මුදල</h3><div class="form-grid">${field('සැපයුම්කරුගේ නම','name','text','නම',true)}${field('දුරකථන','phone','tel','')}${field('ආරම්භක ගෙවිය යුතු මුදල (රු.)','opening','number','0')}</div>${btn('සැපයුම්කරු සුරකින්න')}</form><div class="panel"><h3>සැපයුම්කරු ලෙජරය</h3>${table(['ID','නම','ගෙවිය යුතු ශේෂය','ගෙවීම'],db.suppliers.map(s=>[s.id.slice(-6),s.name,money(s.balance),'<button class="text-btn" data-pay-supplier="'+s.id+'">ගෙවීමක්</button>']))}</div><div id="supplier-pay-area"></div>`)}
function billsPage(){return shell('බිල්පත් ඉතිහාසය','බිල්පතක් තෝරා නැවත මුද්‍රණය කළ හැක.',`<div class="panel">${table(['බිල් අංකය','දිනය','පාරිභෝගිකයා','බර','මුළු මුදල','ගෙවීම',''],db.bills.slice().reverse().map(b=>[b.invoice,b.date,b.customerName,b.weight.toFixed(2)+' kg',money(b.total),b.payment,'<button class="text-btn" data-print="'+b.id+'">මුද්‍රණය</button>']))}</div>`)}
function expensesPage(){return shell('ආදායම් / වියදම්','ව්‍යාපාරයේ අමතර වියදම් සහ වෙනත් ආදායම් සටහන් කරන්න. මිලදී ගැනීමේ COD පිරිවැය batch එකට ඇතුළත් බැවින් මෙහි නැවත ඇතුළත් නොකරන්න.',`<div class="two-col"><form id="expense-form" class="panel form-panel"><h3>වියදමක් ඇතුළත් කරන්න</h3>${field('විස්තරය','description','text','උදා: විදුලිය',true)}${field('මුදල (රු.)','amount','number','0',true)}${field('දිනය','date','date')}${btn('වියදම සුරකින්න')}</form><form id="income-form" class="panel form-panel"><h3>වෙනත් ආදායමක්</h3>${field('විස්තරය','description','text','විස්තරය',true)}${field('මුදල (රු.)','amount','number','0',true)}${field('දිනය','date','date')}${btn('ආදායම සුරකින්න','success')}</form></div><div class="panel"><h3>ගනුදෙනු</h3>${table(['දිනය','වර්ගය','විස්තරය','මුදල'],[...db.expenses.map(e=>[e.date,'වියදම',e.description,'− '+money(e.amount)]),...db.income.map(e=>[e.date,'ආදායම',e.description,'+ '+money(e.amount)])])}</div>`)}
let reportPeriod='daily';
function reportRows(){
 const now=new Date(),rows=[];
 if(reportPeriod==='daily'){
  for(let i=6;i>=0;i--){let d=new Date(now.getFullYear(),now.getMonth(),now.getDate()-i);rows.push({key:localDate(d),label:d.toLocaleDateString('si-LK',{day:'numeric',month:'short'})})}
 }else if(reportPeriod==='weekly'){
  const monday=d=>{let x=new Date(d.getFullYear(),d.getMonth(),d.getDate());x.setDate(x.getDate()-((x.getDay()+6)%7));return x};
  for(let i=7;i>=0;i--){let d=monday(now);d.setDate(d.getDate()-7*i);rows.push({key:localDate(d),label:d.toLocaleDateString('si-LK',{day:'numeric',month:'short'})})}
 }else{
  for(let i=11;i>=0;i--){let d=new Date(now.getFullYear(),now.getMonth()-i,1);rows.push({key:d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0'),label:d.toLocaleDateString('si-LK',{month:'short',year:'2-digit'})})}
 }
 return rows.map(r=>{let bills=db.bills.filter(b=>reportPeriod==='monthly'?String(b.date||'').slice(0,7)===r.key:reportPeriod==='weekly'?(()=>{let d=new Date((b.date||'')+'T00:00:00');let m=new Date(d.getFullYear(),d.getMonth(),d.getDate());m.setDate(m.getDate()-((m.getDay()+6)%7));return localDate(m)===r.key})():b.date===r.key);let expenses=db.expenses.filter(x=>reportPeriod==='monthly'?String(x.date||'').slice(0,7)===r.key:reportPeriod==='weekly'?(()=>{let d=new Date((x.date||'')+'T00:00:00');let m=new Date(d.getFullYear(),d.getMonth(),d.getDate());m.setDate(m.getDate()-((m.getDay()+6)%7));return localDate(m)===r.key})():x.date===r.key).reduce((a,x)=>a+num(x.amount),0);let income=db.income.filter(x=>reportPeriod==='monthly'?String(x.date||'').slice(0,7)===r.key:reportPeriod==='weekly'?(()=>{let d=new Date((x.date||'')+'T00:00:00');let m=new Date(d.getFullYear(),d.getMonth(),d.getDate());m.setDate(m.getDate()-((m.getDay()+6)%7));return localDate(m)===r.key})():x.date===r.key).reduce((a,x)=>a+num(x.amount),0);let sales=bills.reduce((a,x)=>a+num(x.total),0),profit=bills.reduce((a,x)=>a+num(x.profit),0);return {...r,sales,profit:profit-expenses+income,expenses,income,bills:bills.length}})
}
function localDate(d){return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0')}
function reportChart(rows){
 const W=760,H=270,L=62,R=18,T=18,B=48,vals=rows.flatMap(x=>[x.sales,x.profit]),max=Math.max(1,...vals),min=Math.min(0,...vals),span=max-min||1;
 const X=i=>L+(rows.length===1?0:i*(W-L-R)/(rows.length-1)),Y=v=>T+(max-v)*(H-T-B)/span;
 const poly=key=>rows.map((r,i)=>X(i)+','+Y(r[key])).join(' ');
 const grid=[0,.25,.5,.75,1].map(t=>{let v=min+(max-min)*t,y=Y(v);return '<line x1="'+L+'" y1="'+y+'" x2="'+(W-R)+'" y2="'+y+'" stroke="#e8eef4" stroke-width="1"/><text x="'+(L-9)+'" y="'+(y+4)+'" text-anchor="end" fill="#8293a4" font-size="10">'+(Math.round(v/1000*10)/10)+'k</text>'}).join('');
 const labels=rows.map((r,i)=>'<text x="'+X(i)+'" y="'+(H-17)+'" text-anchor="middle" fill="#718397" font-size="10">'+r.label+'</text>').join('');
 const dots=key=>rows.map((r,i)=>'<circle cx="'+X(i)+'" cy="'+Y(r[key])+'" r="3.8" fill="'+(key==='sales'?'#347bd2':'#18a36a')+'"/>').join('');
 return '<div class="report-chart-wrap"><svg class="report-chart" viewBox="0 0 '+W+' '+H+'" role="img" aria-label="විකුණුම් ආදායම සහ ශුද්ධ ලාභය රේඛා ප්‍රස්ථාරය">'+grid+'<polyline points="'+poly('sales')+'" fill="none" stroke="#347bd2" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/><polyline points="'+poly('profit')+'" fill="none" stroke="#18a36a" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>'+dots('sales')+dots('profit')+labels+'</svg></div>'
}
function reportsPage(){let rows=reportRows(),sales=rows.reduce((a,x)=>a+x.sales,0),profit=rows.reduce((a,x)=>a+x.profit,0),expenses=rows.reduce((a,x)=>a+x.expenses,0),income=rows.reduce((a,x)=>a+x.income,0);let periodLabel=reportPeriod==='daily'?'පසුගිය දින 7':reportPeriod==='weekly'?'පසුගිය සති 8':'පසුගිය මාස 12';return shell('ව්‍යාපාර වාර්තා','දෛනික, සතිපතා සහ මාසික ආදායම් හා ලාභ ප්‍රවණතා.',`<div class="report-periods"><button class="btn ${reportPeriod==='daily'?'primary':'secondary'}" data-report-period="daily">දෛනික</button><button class="btn ${reportPeriod==='weekly'?'primary':'secondary'}" data-report-period="weekly">සතිපතා</button><button class="btn ${reportPeriod==='monthly'?'primary':'secondary'}" data-report-period="monthly">මාසික</button></div><div class="stats-grid"><article class="stat-card"><p>${periodLabel} විකුණුම්</p><strong>${money(sales)}</strong></article><article class="stat-card"><p>දළ ලාභය</p><strong>${money(rows.reduce((a,x)=>a+x.profit+x.expenses-x.income,0))}</strong></article><article class="stat-card"><p>අමතර වියදම්</p><strong>${money(expenses)}</strong></article><article class="stat-card"><p>ශුද්ධ ලාභය</p><strong>${money(profit)}</strong></article></div><div class="panel"><div class="report-chart-heading"><div><h3>ආදායම් සහ ලාභ ප්‍රවණතාව</h3><p class="muted">${periodLabel} · රුපියල්</p></div><div class="chart-legend"><span><i class="legend-sales"></i> විකුණුම්</span><span><i class="legend-profit"></i> ශුද්ධ ලාභය</span></div></div>${reportChart(rows)}</div><div class="panel"><h3>${periodLabel} විස්තර</h3>${table(['කාලය','බිල්පත්','විකුණුම්','වියදම්','වෙනත් ආදායම්','ශුද්ධ ලාභය'],rows.slice().reverse().map(x=>[x.label,x.bills,money(x.sales),money(x.expenses),money(x.income),money(x.profit)]))}</div>`)}
function usersPage(){return shell('පරිශීලකයන්','KING සහ QUEEN දෙදෙනාටම සමාන බලතල. වර්ණ දෙක භාවිතා කරන්නේ ක්‍රියාකාරකම හඳුනාගැනීමට පමණි.',`<div class="stats-grid"><article class="stat-card"><p>KING</p><strong>සම්පූර්ණ අවසර</strong><small>නිල් හඳුනාගැනීම</small></article><article class="stat-card"><p>QUEEN</p><strong>සම්පූර්ණ අවසර</strong><small>කොළ හඳුනාගැනීම</small></article></div><div class="panel"><h3>ක්‍රියාකාරකම් සටහන (Audit Log)</h3>${table(['වේලාව','ගිණුම','ක්‍රියාව','විස්තර'],db.audit.map(a=>[new Date(a.date).toLocaleString(),a.user,a.action,a.detail]))}</div>`)}
function settingsPage(){return shell('සැකසුම් සහ දත්ත බැකප්','දත්ත Cloud එක සමඟ සමමුහුර්ත වේ. ආරක්ෂාව සඳහා බැකප් එකක්ද තබාගන්න.',`<form id="settings-form" class="panel form-panel"><h3>වෙළඳසැල් සැකසුම්</h3>${field('වෙළඳසැලේ නම','shopName','text',db.settings.shopName)}${field('ලිපිනය','address','text',db.settings.address)}${field('අපේක්ෂිත ලාභය / kg (රු.)','profitPerKg','number',db.settings.profitPerKg)}${btn('සැකසුම් සුරකින්න')}</form><div class="panel"><h3>දත්ත කළමනාකරණය</h3><div class="button-row"><button class="btn secondary" id="export-data">දත්ත බැකප් බාගන්න (JSON)</button><label class="btn secondary file-label">බැකප් එකක් නැවත ඇතුළත් කරන්න<input type="file" id="import-data" accept=".json,application/json" hidden></label><button class="btn danger" id="clear-data">සියලු දත්ත මකා දමන්න</button></div></div>`)}
function render(){const map={dashboard:dashboard,pos:posPage,purchases:purchasePage,stock:stockPage,customers:customerPage,suppliers:supplierPage,bills:billsPage,expenses:expensesPage,reports:reportsPage,users:usersPage,settings:settingsPage};$('.content').classList.toggle('dashboard-content',page==='dashboard');$('#page-content').classList.toggle('dashboard-active',page==='dashboard');$('#page-content').innerHTML=map[page]();bindPage()}
function bindPage(){
if(page==='reports')$('[data-report-period]').forEach(b=>b.onclick=()=>{reportPeriod=b.dataset.reportPeriod;render()});

$$('[data-go]').forEach(b=>b.onclick=()=>go(b.dataset.go));
if(page==='purchases'){
 const form=$('#purchase-form');
 form.oninput=updatePurchasePreview;
 form.onsubmit=e=>{
  e.preventDefault();
  const f=new FormData(form),rows=$('#purchase-lines .purchase-line');
  const lines=rows.map(el=>({name:el.querySelector('[name=fish]').value.trim(),kg:num(el.querySelector('[name=kg]').value),costPerKg:num(el.querySelector('[name=costPerKg]').value),profitPerKg:num(el.querySelector('[name=profitPerKg]').value)}));
  if(!lines.length||lines.some(x=>!x.name||x.kg<=0||elValue(rows[lines.indexOf(x)],'costPerKg')===''))return toast('සියලු කරවල වර්ගවල බර සහ මිල / kg ඇතුළත් කරන්න');
  const cod=num(f.get('cod')),totalKg=lines.reduce((s,x)=>s+x.kg,0),codPerKg=totalKg?cod/totalKg:0,supplierName=(f.get('supplier')||'').trim();
  lines.forEach(x=>{const landedCost=x.costPerKg+codPerKg;db.batches.push({id:uid(),date:f.get('date')||today(),name:x.name,kg:x.kg,remaining:x.kg,costPerKg:landedCost,baseCostPerKg:x.costPerKg,codPerKg,profitPerKg:x.profitPerKg,sellPricePerKg:landedCost+x.profitPerKg,supplier:supplierName})});
  if(supplierName){let sp=db.suppliers.find(s=>s.name.toLowerCase()===supplierName.toLowerCase());if(!sp){sp={id:'SUP-'+uid(),name:supplierName,phone:'',balance:0,payments:[]};db.suppliers.push(sp)}sp.balance+=lines.reduce((sum,x)=>sum+x.costPerKg*x.kg,0)}
  log('මිලදී ගැනීම',lines.length+' වර්ග / '+totalKg.toFixed(3)+' kg / COD '+money(cod));save();toast('මිලදී ගැනීම සුරැකුණා');render();
 };
 $('#add-line').onclick=()=>{$('#purchase-lines').insertAdjacentHTML('beforeend',purchaseLineHTML());updatePurchasePreview()};
 $('#purchase-lines').onclick=e=>{const b=e.target.closest('.remove-line');if(!b)return;if($('.purchase-line').length>1){b.closest('.purchase-line').remove();updatePurchasePreview()}else toast('අවම වශයෙන් එක් කරවල වර්ගයක් අවශ්‍යයි')};
 updatePurchasePreview();
}
function elValue(row,name){return row?.querySelector('[name='+name+']')?.value}
if(page==='pos'){$$('[data-fish]').forEach(b=>b.onclick=()=>{selectedFish=b.dataset.fish;calc='0';weightConfirmed=false;render()});const posLayout=$('.pos-layout'),openCalc=()=>{posLayout.classList.add('calculator-open')},closeCalc=()=>{posLayout.classList.remove('calculator-open')};$('#open-calculator').onclick=openCalc;$('#close-calculator').onclick=closeCalc;let touchStartX=0,touchStartY=0;const swipeArea=$('#page-content');swipeArea.addEventListener('touchstart',e=>{if(!e.changedTouches.length)return;touchStartX=e.changedTouches[0].clientX;touchStartY=e.changedTouches[0].clientY},{passive:true});swipeArea.addEventListener('touchend',e=>{if(!e.changedTouches.length)return;let dx=e.changedTouches[0].clientX-touchStartX,dy=e.changedTouches[0].clientY-touchStartY;if(Math.abs(dx)>55&&Math.abs(dx)>Math.abs(dy)*1.15){if(dx<0&&!posLayout.classList.contains('calculator-open'))openCalc();else if(dx>0&&posLayout.classList.contains('calculator-open'))closeCalc()}},{passive:true});$$('[data-key]').forEach(b=>b.onclick=()=>{let k=b.dataset.key;if(k==='C'){calc='0';weightConfirmed=false}else if(k==='⌫'){calc=calc.length>1?calc.slice(0,-1):'0';weightConfirmed=false}else if(k==='✓'){if(num(calc)>0){weightConfirmed=true;closeCalc();render();toast('බර තහවුරු කළා')}else toast('බර ඇතුළත් කරන්න');return}else if(k==='.'&&!calc.includes('.'))calc+='.';else if(k==='00'||k==='000')calc=calc==='0'?'0':calc+k;else calc=calc==='0'?k:calc+k;$('#calc-value').textContent=calc});$('#add-cart').onclick=()=>{let kg=weightConfirmed?num(calc):0;if(!selectedFish)return toast('කරවල වර්ගයක් තෝරන්න');if(!kg)return toast('බර ඇතුළත් කරන්න');if(kg>stockByName(selectedFish))return toast('ප්‍රමාණවත් තොග නැත');let remain=kg,parts=db.batches.filter(b=>b.name===selectedFish&&b.remaining>0).sort((a,b)=>a.date.localeCompare(b.date));for(const b of parts){if(remain<=0)break;let take=Math.min(remain,b.remaining),price=b.costPerKg+num(b.profitPerKg??db.settings.profitPerKg);cart.push({name:b.name,batch:b.id,kg:take,price,total:take*price,costPerKg:b.costPerKg});remain-=take}calc='0';weightConfirmed=false;render()};$$('[data-remove]').forEach(b=>b.onclick=()=>{cart.splice(Number(b.dataset.remove),1);render()});$('#complete-sale').onclick=()=>{if(!cart.length)return toast('විකුණුම් ලැයිස්තුව හිස්ය');let total=cart.reduce((s,x)=>s+x.total,0),cost=cart.reduce((s,x)=>s+x.kg*x.costPerKg,0),weight=cart.reduce((s,x)=>s+x.kg,0),type=$('#pay-type').value,paid=num($('#paid-now').value);if(type==='cash')paid=total;if(type==='credit')paid=0;if(type==='partial'&&(paid<=0||paid>=total))return toast('කොටස් ගෙවීමේ මුදල පරීක්ෂා කරන්න');if(paid>total)return toast('ගෙවූ මුදල බිල්පතට වඩා වැඩියි');let cid=$('#pos-customer').value,c=db.customers.find(x=>x.id===cid),due=total-paid;if(due>0&&!c)return toast('ණයට විකිණීමට පාරිභෝගිකයෙක් තෝරන්න');let invoice='BFS-'+String(db.nextInvoice++).padStart(5,'0');let bill={id:uid(),invoice,date:today(),created:new Date().toISOString(),customerId:cid,customerName:c?.name||'සාමාන්‍ය පාරිභෝගිකයා',lines:cart.map(x=>({...x})),weight,total,cost,profit:total-cost,paid,due,payment:type};cart.forEach(x=>{let b=db.batches.find(y=>y.id===x.batch);b.remaining=Math.max(0,b.remaining-x.kg)});if(due>0)c.balance+=due;db.bills.push(bill);log('විකුණුම',invoice+' · '+money(total));save();cart=[];selectedFish='';render();toast('විකිණීම සාර්ථකයි');printBill(bill)}}
if(page==='stock')$('#adjust-form').onsubmit=e=>{e.preventDefault();let f=new FormData(e.target),b=db.batches.find(x=>x.id===f.get('batch')),kg=num(f.get('kg'));if(!b||!kg||kg>b.remaining)return toast('බර පරීක්ෂා කරන්න');b.remaining-=kg;log('තොග අඩු කිරීම',b.name+' '+kg+'kg · '+f.get('reason'));save();render();toast('තොගය යාවත්කාලීන කළා')};
if(page==='customers'){$('#customer-form').onsubmit=e=>{e.preventDefault();let f=new FormData(e.target);db.customers.push({id:'CUS-'+uid(),name:f.get('name'),phone:f.get('phone'),balance:num(f.get('opening')),payments:[]});log('පාරිභෝගිකයා එක් කළා',f.get('name'));save();render()};$$('[data-pay-customer]').forEach(b=>b.onclick=()=>paymentForm('customer',b.dataset.payCustomer))}
if(page==='suppliers'){$('#supplier-form').onsubmit=e=>{e.preventDefault();let f=new FormData(e.target);db.suppliers.push({id:'SUP-'+uid(),name:f.get('name'),phone:f.get('phone'),balance:num(f.get('opening')),payments:[]});log('සැපයුම්කරු එක් කළා',f.get('name'));save();render()};$$('[data-pay-supplier]').forEach(b=>b.onclick=()=>paymentForm('supplier',b.dataset.paySupplier))}
if(page==='bills')$$('[data-print]').forEach(b=>b.onclick=()=>printBill(db.bills.find(x=>x.id===b.dataset.print)));
if(page==='expenses'||page==='income'){}
if(page==='expenses'){['expense','income'].forEach(type=>{let form=$('#'+type+'-form');form.onsubmit=e=>{e.preventDefault();let f=new FormData(form),obj={id:uid(),date:f.get('date')||today(),description:f.get('description'),amount:num(f.get('amount'))};(type==='expense'?db.expenses:db.income).push(obj);log(type==='expense'?'වියදමක්':'වෙනත් ආදායමක්',obj.description+' '+money(obj.amount));save();render()}})}
if(page==='settings'){$('#settings-form').onsubmit=e=>{e.preventDefault();let f=new FormData(e.target);db.settings={shopName:f.get('shopName'),address:f.get('address'),profitPerKg:num(f.get('profitPerKg'))};log('සැකසුම් වෙනස් කළා');save();toast('සුරැකුණා')};$('#export-data').onclick=()=>{let blob=new Blob([JSON.stringify(db,null,2)],{type:'application/json'}),a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download='boat-fish-shop-backup-'+today()+'.json';a.click();URL.revokeObjectURL(a.href)};$('#import-data').onchange=e=>{let file=e.target.files[0];if(!file)return;let r=new FileReader();r.onload=()=>{try{let data=JSON.parse(r.result);if(!data.batches||!data.bills)throw Error();db=data;save();log('බැකප් නැවත ඇතුළත් කළා');render();toast('බැකප් එක සාර්ථකව ඇතුළත් කළා')}catch(err){toast('මෙම බැකප් ගොනුව වලංගු නැත')}};r.readAsText(file)};$('#clear-data').onclick=()=>{if(confirm('සියලුම දත්ත මකා දමන්නද? මෙය ආපසු හැරවිය නොහැක.')){db=defaultData();save();log('දත්ත reset කළා');render()}}}
}
function paymentForm(type,id){let obj=(type==='customer'?db.customers:db.suppliers).find(x=>x.id===id),area=type==='customer'?'customer-pay-area':'supplier-pay-area';$('#'+area).innerHTML='<form id="ledger-pay-form" class="panel form-panel"><h3>'+obj.name+' · ඉතිරි '+money(obj.balance)+'</h3><div class="form-grid">'+field('ගෙවන මුදල (රු.)','amount','number','0',true)+selectField('ගෙවීමේ ක්‍රමය','method',[['cash','මුදල්'],['bank','බැංකු'],['other','වෙනත්']])+'</div>'+btn('ගෙවීම සුරකින්න')+'</form>';$('#ledger-pay-form').onsubmit=e=>{e.preventDefault();let f=new FormData(e.target),amount=num(f.get('amount'));if(!amount||amount>obj.balance)return toast('ගෙවීමේ මුදල පරීක්ෂා කරන්න');obj.balance-=amount;obj.payments.push({date:today(),amount,method:f.get('method'),user});log(type==='customer'?'පාරිභෝගික ගෙවීම':'සැපයුම්කරුට ගෙවීම',obj.name+' '+money(amount));save();render()}}
function printBill(b){let w=window.open('','_blank','width=420,height=650');if(!w)return toast('මුද්‍රණ කවුළුව අවහිර කර ඇත');w.document.write('<html><head><title>'+b.invoice+'</title><style>body{font:12px monospace;width:280px;margin:10px auto;color:#000}h2,p{text-align:center;margin:5px}table{width:100%;border-collapse:collapse}td{padding:4px 0;border-bottom:1px dashed #aaa}.right{text-align:right}.total{font-weight:bold;border-top:1px solid #000;padding-top:8px}@media print{@page{margin:4mm;size:80mm auto}}</style></head><body><h2>'+db.settings.shopName+'</h2><p>'+db.settings.address+'</p><hr><p>'+b.invoice+'<br>'+b.date+'</p><hr><table>'+b.lines.map(x=>'<tr><td>'+x.name+'<br>'+x.kg.toFixed(3)+'kg × '+money(x.price)+'</td><td class="right">'+money(x.total)+'</td></tr>').join('')+'</table><hr><p class="right">මුළු බර: '+b.weight.toFixed(3)+' kg</p><p class="right total">එකතුව: '+money(b.total)+'</p><p class="right">ගෙවූ මුදල: '+money(b.paid)+'</p><p class="right">ණය: '+money(b.due)+'</p><hr><p>ස්තුතියි! නැවත එන්න.</p><script>window.onload=()=>window.print()<\/script></body></html>');w.document.close()}
$('#today').textContent=new Date().toLocaleDateString('si-LK',{day:'numeric',month:'short',year:'numeric'});
