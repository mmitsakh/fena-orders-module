import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Route, Routes } from 'react-router';
import './index.css';
import { Layout } from './components/Layout';
import { AdminOrder, AdminOrders } from './pages/Admin';
import { Basket } from './pages/Basket';
import { Checkout } from './pages/Checkout';
import { MyOrder, MyOrders } from './pages/MyOrders';
import { Shop } from './pages/Shop';
import { SignIn } from './pages/SignIn';
import { SessionProvider } from './session';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <SessionProvider>
      <BrowserRouter>
        <Routes>
          <Route element={<Layout />}>
            <Route index element={<Shop />} />
            <Route path="basket" element={<Basket />} />
            <Route path="sign-in" element={<SignIn />} />
            <Route path="checkout" element={<Checkout />} />
            <Route path="orders" element={<MyOrders />} />
            <Route path="orders/:id" element={<MyOrder />} />
            <Route path="admin" element={<AdminOrders />} />
            <Route path="admin/orders/:id" element={<AdminOrder />} />
          </Route>
        </Routes>
      </BrowserRouter>
    </SessionProvider>
  </StrictMode>,
);
