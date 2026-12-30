const form=document.querySelector('form')
if(form){
 const [from,to,date,count]=form.querySelectorAll('input')
 const now=new Date()
 date.min=new Date(+now-now.getTimezoneOffset()*60000).toISOString().slice(0,10)
 const back=form.querySelector('.backdate input')
 const tabs=[...document.querySelectorAll('.modes button')]
 let mode=0
 function chooseTrip(i){
  mode=i
  tabs.forEach((t,k)=>t.setAttribute('aria-pressed',String(i===k)))
  back.parentElement.hidden=back.disabled=i!==1
  back.required=i===1
  form.classList.toggle('returning',i===1)
  from.placeholder=i===2?'Alamat / bandara':'Kota atau alamat'
  to.placeholder=i===2?'Bandara / alamat':'Mau ke mana?'
 }
 tabs.forEach((t,i)=>t.onclick=()=>chooseTrip(i))
 date.oninput=()=>{back.min=date.value||date.min;if(back.value<back.min)back.value=''}
 back.min=date.min
 chooseTrip(0)
 form.addEventListener('submit',e=>{
  e.preventDefault()
  const selected=document.querySelector('.chosen article:not([hidden]) h3')?.textContent
  const day=new Date(date.value+'T12:00').toLocaleDateString('id-ID',{dateStyle:'long'})
  const trip=tabs[mode].textContent+(mode===1?', kembali '+new Date(back.value+'T12:00').toLocaleDateString('id-ID',{dateStyle:'long'}):'')
  location.assign(form.action+'?text='+encodeURIComponent('Halo Berkah Jaya Trans, apakah ada armada tersedia pada '+day+' dari '+from.value.trim()+' ke '+to.value.trim()+' untuk '+count.value+' orang? '+trip+'. '+(selected?'Pilihan saya: '+selected+'. ':'')+'Mohon info tarif dan fasilitasnya.'))
 })
}
document.querySelectorAll('.choices').forEach(group=>{
 const cards=group.parentElement.querySelectorAll('article')
 group.querySelectorAll('button').forEach(b=>b.onclick=()=>{
  if(group.parentElement.id==='rute'){const airport=b.dataset.unit==='3';if(airport||document.querySelectorAll('.modes button')[2].getAttribute('aria-pressed')==='true')document.querySelectorAll('.modes button')[airport?2:0].click()}
  group.parentElement.classList.add('chosen')
  group.querySelectorAll('button').forEach(t=>t.setAttribute('aria-pressed',String(b===t)))
  cards.forEach((card,i)=>card.hidden=i!==Number(b.dataset.unit))
 })
})
const dialog=document.querySelector('dialog')
if(dialog){
 dialog.querySelector('button').onclick=()=>dialog.close()
 dialog.onclick=e=>{if(e.target===dialog)dialog.close()}
 document.querySelectorAll('.zoom').forEach(b=>b.onclick=()=>{
  const photo=b.querySelector('img')
  dialog.querySelector('img').src=photo.src
  dialog.querySelector('img').alt=photo.alt
  dialog.querySelector('p').textContent=photo.alt
  dialog.showModal()
 })
}
const copy=document.querySelector('.copy')
if(copy)copy.onclick=async()=>{
 const addr=document.querySelector('#address')
 try{await navigator.clipboard.writeText(addr.textContent);copy.textContent='Alamat tersalin'}
 catch{window.getSelection().selectAllChildren(addr);copy.textContent='Salin teks yang dipilih'}
}
if('IntersectionObserver' in window && !matchMedia('(prefers-reduced-motion: reduce)').matches){
 const io=new IntersectionObserver(entries=>entries.forEach(({target,isIntersecting})=>{
  if(!isIntersecting)return
  target.classList.add('reveal')
  io.unobserve(target)
 }),{threshold:.08})
 document.querySelectorAll('.split>div:not(.map-frame),.booking,.services>div,.visit>div,.catalog h2,.strips figure').forEach((el,i)=>{
  el.style.animationDelay=(el.closest('.strips')?i%4*75:0)+'ms'
  io.observe(el)
 })
}


document.querySelectorAll('.album').forEach(album=>{
 const photos=album.querySelectorAll('figure')
 const thumbs=album.querySelectorAll('.thumbs button')
 thumbs.forEach((b,i)=>b.onclick=()=>{
  photos.forEach((f,k)=>f.hidden=i!==k)
  thumbs.forEach((t,k)=>t.setAttribute('aria-pressed',String(i===k)))
 })
})

const query=new URLSearchParams(location.search)
for(const [id,key] of [['pilih','unit'],['rute','layanan']]){
 const value=query.get(key)
 if(value && /^[0-9]$/.test(value))document.querySelector('#'+id+' [data-unit="'+value+'"]')?.click()
}
const header=document.querySelector('header')
function updateHeader(){header.classList.toggle('solid',window.scrollY>12)}
updateHeader()
addEventListener('scroll',updateHeader,{passive:true})
addEventListener('pageshow',updateHeader)

function setupReviews(section){
 const track=section.querySelector('.review-track')
 const pager=section.querySelector('.pager')
 const [prev,next]=pager.children
 function sync(){
  const end=track.scrollWidth-track.clientWidth
  pager.hidden=end<=1
  prev.disabled=track.scrollLeft<=1
  next.disabled=track.scrollLeft>=end-1
 }
 for(const button of [prev,next])button.onclick=()=>{
  const step=track.children[1].offsetLeft-track.children[0].offsetLeft
  track.scrollBy({left:button===prev?-step:step,behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'})
 }
 track.addEventListener('scroll',sync,{passive:true})
 new ResizeObserver(sync).observe(track)
 sync()
 function element(tag,text){
  const el=document.createElement(tag)
  el.textContent=text
  return el
 }
 function card(review){
  const author=review.authorAttribution
  const figure=document.createElement('figure')
  const caption=document.createElement('figcaption')
  const name=element(author.uri?'a':'b',author.displayName)
  if(author.uri?.startsWith('https://'))name.href=author.uri
  if(author.photoUri?.startsWith('https://')){
   const photo=new Image(32,32)
   photo.alt=''
   photo.onerror=()=>photo.remove()
   photo.src=author.photoUri
   name.prepend(photo)
  }
  const stars=element(review.googleMapsUri?'a':'span','★'.repeat(review.rating))
  stars.className='stars'
  stars.setAttribute('aria-label',review.rating+' dari 5 bintang')
  if(review.googleMapsUri?.startsWith('https://'))stars.href=review.googleMapsUri
  caption.append(name,stars)
  figure.append(element('blockquote',review.originalText.text),caption)
  return figure
 }
 async function load(){
  try{
   const response=await fetch('/api/bjt/reviews',{cache:'no-store'})
   if(!response.ok)return
   const {rating,userRatingCount,reviews}=await response.json()
   if(!Number.isFinite(rating)||!Number.isInteger(userRatingCount))return
   const cards=reviews.filter(r=>r.originalText?.text && r.authorAttribution?.displayName).map(card)
   document.querySelector('#score').textContent=rating.toLocaleString('id-ID',{minimumFractionDigits:1})+' dari '+userRatingCount+' ulasan'
   document.querySelector('#source').textContent=cards.length?'Diurutkan menurut relevansi':'Lihat ulasan di Google Maps'
   track.replaceChildren(...cards)
   track.scrollLeft=0
   sync()
  }catch{/* Keep the dated excerpts when offline. */}
 }
 if(location.protocol==='file:')return
 const observer=new IntersectionObserver(([entry])=>{
  if(entry.isIntersecting){observer.disconnect();load()}
 },{rootMargin:'600px'})
 observer.observe(section)
}
document.querySelectorAll('.testimonials').forEach(setupReviews)
