async page => {
 await page.unrouteAll();
 const url='http://127.0.0.1:5187/tests/fixtures/error-boundary-preview.html?tab=reviews#current';
 await page.goto(url);
 await page.evaluate(()=>sessionStorage.removeItem('error-boundary-failed-once'));
 await page.reload();
 await page.getByRole('heading',{name:'This section could not load'}).waitFor();
 await page.getByRole('button',{name:'Refresh page',exact:true}).click();
 await page.getByRole('heading',{name:'Section loaded successfully'}).waitFor();
 if(page.url()!==url)throw new Error('Refresh lost the current tab or anchor');
}
