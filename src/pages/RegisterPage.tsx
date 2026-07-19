import { apiFetch } from '@/lib/apiClient';
import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { AuthenticationShell } from '@/components/AuthenticationShell';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';

const RegisterPage = () => {
  const navigate = useNavigate();
  const [loading, setLoading] = useState(false);
  const [formData, setFormData] = useState({
    username: '',
    email: '',
    password: '',
    confirmPassword: '',
    firstName: '',
    lastName: '',
    companyName: ''
  });

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setFormData({
      ...formData,
      [e.target.name]: e.target.value
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    
    if (formData.password !== formData.confirmPassword) {
      toast.error('Passwords do not match');
      return;
    }

    if (formData.password.length < 8) {
      toast.error('Password must be at least 8 characters long');
      return;
    }

    setLoading(true);
    
    try {
      // Step 1: Register the user
      const registerResponse = await apiFetch('/api/auth/register', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          username: formData.username,
          email: formData.email,
          password: formData.password,
          first_name: formData.firstName,
          last_name: formData.lastName,
          company_name: formData.companyName
        }),
      });

      const registerResult = await registerResponse.json();

      if (!registerResponse.ok) {
        toast.error(registerResult.error || 'Registration failed');
        return;
      }

      // Step 2: Automatically log in the user
      const loginResponse = await apiFetch('/api/auth/login', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          email: formData.email,
          password: formData.password
        }),
      });

      const loginResult = await loginResponse.json();

      if (loginResponse.ok && loginResult.success) {
        // Store tokens
        localStorage.setItem('sessionToken', loginResult.sessionToken);
        localStorage.setItem('refreshToken', loginResult.refreshToken);
        
        toast.success('Registration successful! Welcome to Forecast Alchemy Studio.');
        
        // Check setup status and navigate accordingly
        try {
          const sessionToken = loginResult.sessionToken;
          const setupResponse = await apiFetch('/api/auth/setup/status', {
            headers: {
              'Authorization': `Bearer ${sessionToken}`
            }
          });
          
          if (setupResponse.ok) {
            const status = await setupResponse.json();
            if (status.setupRequired) {
              // Setup is required, navigate to setup wizard
              window.location.href = '/setup';
            } else {
              // Setup is complete, navigate to forecast
              window.location.href = '/forecast';
            }
          } else {
            // Fallback to forecast page
            window.location.href = '/forecast';
          }
        } catch (error) {
          console.error('Error checking setup status:', error);
          // Fallback to forecast page
          window.location.href = '/forecast';
        }
      } else {
        toast.error('Registration successful, but automatic login failed. Please log in manually.');
        navigate('/login');
      }
    } catch (error) {
      console.error('Registration error:', error);
      toast.error('Registration failed. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthenticationShell footer={<>Already registered? <button className="font-medium text-blue-600 hover:text-blue-700" onClick={() => navigate('/login')}>Log in</button></>}>
      <Card className="w-full max-w-[540px] shadow-card">
          <CardHeader className="pb-4">
            <p className="enterprise-kicker">New workspace</p>
            <CardTitle className="text-2xl">Create your account</CardTitle>
            <p className="text-sm leading-6 text-slate-600">
              Create the company owner account. Organization structure and planning rules come next.
            </p>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="firstName">First Name *</Label>
                  <Input id="firstName" name="firstName" required value={formData.firstName} onChange={handleInputChange} placeholder="John" autoComplete="given-name" />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="lastName">Last Name *</Label>
                  <Input id="lastName" name="lastName" required value={formData.lastName} onChange={handleInputChange} placeholder="Doe" autoComplete="family-name" />
                </div>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="username">Username *</Label>
                <Input id="username" name="username" required value={formData.username} onChange={handleInputChange} placeholder="johndoe" autoComplete="username" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="email">Email Address *</Label>
                <Input id="email" name="email" type="email" required value={formData.email} onChange={handleInputChange} placeholder="john@company.com" autoComplete="email" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="companyName">Company Name *</Label>
                <Input id="companyName" name="companyName" required value={formData.companyName} onChange={handleInputChange} placeholder="Your Company Inc." autoComplete="organization" />
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="password">Password *</Label>
                  <Input id="password" name="password" type="password" required minLength={8} value={formData.password} onChange={handleInputChange} placeholder="8+ characters" autoComplete="new-password" />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="confirmPassword">Confirm Password *</Label>
                  <Input id="confirmPassword" name="confirmPassword" type="password" required minLength={8} value={formData.confirmPassword} onChange={handleInputChange} placeholder="Repeat password" autoComplete="new-password" />
                </div>
              </div>
              <p className="text-xs leading-5 text-slate-500">By continuing, you confirm you are authorized to create this company workspace.</p>
              <Button type="submit" className="w-full" disabled={loading}>
                {loading ? <><Loader2 className="h-4 w-4 animate-spin" /> Creating account…</> : 'Create account'}
              </Button>
            </form>
          </CardContent>
      </Card>
    </AuthenticationShell>
  );
};

export default RegisterPage;
