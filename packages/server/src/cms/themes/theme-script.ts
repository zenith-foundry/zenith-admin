/**
 * 主题暗色初始化脚本（head 内先行执行防闪烁）+ 切换按钮事件委托。
 * 独立为纯字符串模块，供主题渲染与直出 HTML 的 CSP 预计算共用，不引入 React 依赖。
 */
export const THEME_TOGGLE_SCRIPT = `(function(){try{
var t=localStorage.getItem('cms_theme');if(t==='dark'||t==='light'){document.documentElement.setAttribute('data-theme',t);}
var mode=document.querySelector('meta[name="cms-theme-mode"]');
document.addEventListener('click',function(e){
var b=e.target&&e.target.closest?e.target.closest('.theme-toggle'):null;if(!b)return;
var h=document.documentElement;var cur=h.getAttribute('data-theme');
var dark=cur==='dark'||(!cur&&(mode&&mode.content==='dark'||window.matchMedia('(prefers-color-scheme: dark)').matches));
var next=dark?'light':'dark';
h.setAttribute('data-theme',next);localStorage.setItem('cms_theme',next);});
}catch(e){}})();`;
