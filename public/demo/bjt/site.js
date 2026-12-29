const form=document.querySelector('form')
if(form){
 const [from,to,date,count]=form.querySelectorAll('input')
 const now=new Date()
 date.min=new Date(+now-now.getTimezoneOffset()*60000).toISOString().slice(0,10)
 form.addEventListener('submit',e=>{
  e.preventDefault()
  const selected=document.querySelector('.chosen article:not([hidden]) h3')?.textContent
  const day=new Date(date.value+'T12:00').toLocaleDateString('id-ID',{dateStyle:'long'})
  location.assign(form.action+'?text='+encodeURIComponent('Halo Berkah Jaya Trans, apakah ada armada tersedia pada '+day+' dari '+from.value.trim()+' ke '+to.value.trim()+' untuk '+count.value+' orang? '+(selected?'Pilihan saya: '+selected+'. ':'')+'Mohon info tarif dan fasilitasnya.'))
 })
}
const gallery=document.querySelector('.gallery')
if(gallery){
 const photos=[...gallery.querySelectorAll('figure')]
 let current=0
 gallery.querySelectorAll('button').forEach((button,i)=>button.onclick=()=>{
  current=(current+(i?1:-1)+photos.length)%photos.length
  photos.forEach((photo,j)=>photo.hidden=j!==current)
  gallery.querySelector('span').textContent=(current+1)+' / '+photos.length
 })
}
document.querySelectorAll('.choices').forEach(group=>{
 const cards=group.parentElement.querySelectorAll('article')
 group.querySelectorAll('button').forEach(b=>b.onclick=()=>{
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
 document.querySelectorAll('.split>div,.booking,.services>div,.visit>div,.catalog h2,.strips figure,.location iframe').forEach((el,i)=>{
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
