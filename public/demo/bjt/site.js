const form=document.querySelector('form')
if(form){
 const [from,to,date,count]=form.querySelectorAll('input')
 const now=new Date()
 date.min=new Date(+now-now.getTimezoneOffset()*60000).toISOString().slice(0,10)
 form.addEventListener('submit',e=>{
  e.preventDefault()
  const day=new Date(date.value+'T12:00').toLocaleDateString('id-ID',{dateStyle:'long'})
  location.assign(form.action+'?text='+encodeURIComponent('Halo Berkah Jaya Trans, apakah ada armada tersedia pada '+day+' dari '+from.value.trim()+' ke '+to.value.trim()+' untuk '+count.value+' orang? Mohon info tarif dan fasilitasnya.'))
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
