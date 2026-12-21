// ImageBitmap caching shares decoded pixels. Sharing the Source before the first
// render also lets Three reuse a GPU texture when its sampling/format agree.
// UV transforms, color space and sampler choices remain on each Texture.
export function shareTextureSources(root,sources=new WeakMap()) {
  const seen=new Set();let reused=0,unique=0;
  root.traverse(object=>{
    for(const material of Array.isArray(object.material)?object.material:[object.material]){
      if(!material)continue;
      for(const texture of Object.values(material)){
        if(!texture?.isTexture||seen.has(texture))continue;
        seen.add(texture);
        const data=texture.source?.data;
        if(!data||typeof data!=='object'||Array.isArray(data))continue;
        const source=sources.get(data);
        if(source){if(texture.source!==source){texture.source=source;reused++;}}
        else {sources.set(data,texture.source);unique++;}
      }
    }
  });
  return {reused,unique};
}
